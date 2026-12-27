// W3.2 S7: the Approve box's markup. Pure: model in, markup out. No box is ticked by default, Approve is a real disabled
// button with its reason next to it, and the server's words never appear.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_TICKS, approveModel, freshTicks, tickBox } from '../public/v5/features/approve/approve.model.js';
import { approveView } from '../public/v5/features/approve/approve.view.js';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { reviewView } from '../public/v5/features/review/review.view.js';
import { SLOTS } from '../public/v5/features/review/review.slots.js';

const check = (id, status) => ({ id, status, label: 'SERVER-LABEL <b>', detail: 'SERVER-DETAIL' });
const detail = (over = {}) => ({
  item: { id: 'cnt_1', state: 'review_required', current_version_id: 'v2' },
  version: { id: 'v2', version_no: 3 }, render: { id: 'r1', status: 'succeeded' },
  qc: { id: 'qc1', render_id: 'r1', result: 'warn', checks: [check('creator.visuals', 'manual'), check('privacy.media', 'fail'), check('captions.face_clearance', 'fail')] },
  qcOverridable: ['captions.face_clearance'], approvals: [], posts: [],
  qcAccept: { renderId: 'r1', acceptable: [{ id: 'captions.face_clearance', finding: 'f' }], hard: [{ id: 'privacy.media', why: 'x' }],
    privacy: { finding: 'pf', groups: [{ key: 'a1', name: 'tab <x>.png', moments: [{ start: 65, end: 70 }] }] } },
  ...over,
});
const draw = (d, t = EMPTY_TICKS, opts = {}) => String(approveView(approveModel(d, freshTicks(d, t)), opts));

test('one box per check, per screen, and the one tick: none ticked, each with its own words', () => {
  const m = draw(detail());
  assert.match(m, /<input type="checkbox" data-box="creator.visuals">/);
  assert.match(m, /I checked it: Pictures and captions look right at phone size/);
  assert.match(m, /<input type="checkbox" data-screen="a1">/);
  assert.match(m, /I looked at tab &lt;x&gt;.png at 1:05 and nothing private shows/);
  assert.match(m, /<input type="checkbox" data-accept>/);
  assert.match(m, /I watched this version and it is fine as it is/);
  assert.doesNotMatch(m, /checked>|checked=/);
  assert.doesNotMatch(m, /SERVER-|style=/);
});

test('until it can be pressed Approve is not shown: the sentence in its place says what is missing', () => {
  const m = draw(detail());
  assert.match(m, /<p class="ap-why" id="ap-why">Look at 1 screen and tick its box\.<\/p>/);
  assert.match(m, /<button type="button" class="btn k ap-go" data-go disabled hidden aria-describedby="ap-why">Approve version\s3<\/button>/);
});

test('a ticked box is drawn ticked; when everything is done the button is on and no reason is shown', () => {
  const d = detail({ qc: { ...detail().qc, result: 'warn', checks: [check('creator.visuals', 'manual')] }, qcOverridable: [], qcAccept: { renderId: 'r1', acceptable: [], hard: [] } });
  const t = tickBox(d, freshTicks(d, EMPTY_TICKS), 'creator.visuals', true);
  const m = draw(d, t);
  assert.match(m, /data-box="creator.visuals" checked>/);
  assert.match(m, /<button type="button" class="btn k ap-go" data-go>Approve version\s3<\/button>/);
  assert.match(m, /<p class="ap-why" id="ap-why"><\/p>/);
});

test('while approving everything is locked and says so; a message is announced', () => {
  const d = detail({ qc: { ...detail().qc, checks: [check('creator.visuals', 'manual')] }, qcOverridable: [], qcAccept: null });
  const t = tickBox(d, freshTicks(d, EMPTY_TICKS), 'creator.visuals', true);
  const busy = draw(d, t, { busy: true });
  assert.match(busy, /data-box="creator.visuals" checked disabled>/);
  assert.match(busy, /data-go aria-disabled="true" aria-busy="true">Approving\.\.\.<\/button>/, 'keeps the focus while busy');
  assert.match(draw(d, t, { say: 'It did not work' }), /<p class="say bad ap-say" role="alert">It did not work<\/p>/);
});

test('nothing at all for a video that is not in review', () => {
  assert.equal(String(approveView(null)), '');
});

test('the Review screen has exactly the Approve slot, and with it the older-app line is gone', () => {
  assert.equal(SLOTS.length, 1);
  assert.equal(typeof SLOTS[0].mount, 'function');
  const page = String(reviewView(reviewModel(detail(), { now: 0 }), { slots: SLOTS }));
  assert.match(page, /id="rv-slot-0"/);
  assert.doesNotMatch(page, /older app/);
});

test('each screen shows its picture (a still from this app only) and a button per moment that plays the video from there', () => {
  const groups = [
    { key: 'a1', name: 'tab <x>.png', url: '/files/media/tab.png', moments: [{ start: 65, end: 70 }, { start: 3, end: 4 }] },
    { key: 'a2', name: 'term.mp4', url: 'https://elsewhere.example/t.png', moments: [] },
  ];
  const d = detail({ qcAccept: { ...detail().qcAccept, privacy: { finding: 'pf', groups } } });
  const m = draw(d);
  assert.match(m, /<img class="ap-shot" src="\/files\/media\/tab.png" alt="Picture of tab &lt;x&gt;.png" loading="lazy">/);
  assert.equal((m.match(/<img /g) ?? []).length, 1, 'no picture from another site');
  assert.match(m, /<button type="button" class="btn ap-seek" data-seek="65">Play from 1:05<\/button>/);
  assert.match(m, /<button type="button" class="btn ap-seek" data-seek="3">Play from 0:03<\/button>/);
  assert.equal((m.match(/data-seek=/g) ?? []).length, 2, 'a screen with no moment has no play button');
  // While approving the boxes are locked, but playing a moment changes nothing, so it stays.
  assert.match(draw(d, EMPTY_TICKS, { busy: true }), /<button type="button" class="btn ap-seek" data-seek="65">Play from 1:05<\/button>/);
  // Each screen is a group named after it, so two "Play from" buttons are told apart by a screen reader.
  assert.match(m, /<div class="ap-screen" role="group" aria-label="tab &lt;x&gt;.png">/);
});

test('with its question open, Approve is off with aria-disabled: a second press on it can be answered', () => {
  const d = detail({ qc: { ...detail().qc, checks: [check('creator.visuals', 'manual')] }, qcOverridable: [], qcAccept: null });
  const m = draw(d, tickBox(d, freshTicks(d, EMPTY_TICKS), 'creator.visuals', true), { asking: true });
  assert.match(m, /data-go aria-disabled="true">Approve version\s3<\/button>/);
  assert.doesNotMatch(m, /data-go[^>]*\sdisabled/);
});
