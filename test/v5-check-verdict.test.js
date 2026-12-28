// Check answers "can I post this?" in one line, says under each line what was found, and leads to where it is put right.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { reviewView } from '../public/v5/features/review/review.view.js';
import { wayTo } from '../public/v5/features/review/ways.model.js';
import { createArrival, lineAt } from '../public/v5/features/edit/at.route.js';
import { outputClock, takeTime } from '../public/v5/features/edit/clock.model.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { PKG, TAKE, RULES } from './v5-edit-fixture.js';

const GAP = '2 silence(s) longer than 1.6s (max 2.3s).';
const page = (checks, { provider = 'recording', slots = [{}], ...over } = {}) => {
  const d = {
    item: { id: 'cnt_1', title: 'Made up', state: 'review_required', current_version_id: 'v1' },
    version: { id: 'v1', version_no: 1, package: { generation: provider === 'recording' ? { method: 'manual', provider } : { method: 'model', provider } } },
    render: { id: 'r1' }, qc: { id: 'q', render_id: 'r1', result: 'warn', checks: checks.map(([id, status, detail = '']) => ({ id, status, detail, label: '' })) },
    approvals: [], posts: [], urls: { video: '/files/m/a.mp4' }, ...over,
  };
  const model = reviewModel(d, { now: 0, tz: 'UTC' });
  return { d, model, markup: String(reviewView(model, { slots })) };
};

test('the answer in one line: ready, worth a look, stopped, or both', () => {
  const say = (...checks) => page(checks).model.verdict;
  assert.deepEqual(say(['video.format', 'pass'], ['creator.visuals', 'manual']), { say: 'Ready to post', ready: true });
  assert.deepEqual(say(['audio.silence', 'warn', GAP]), { say: '1 thing to look at', ready: false });
  assert.deepEqual(say(['audio.silence', 'warn', GAP], ['captions.fit', 'warn']), { say: '2 things to look at', ready: false });
  assert.deepEqual(say(['video.format', 'fail']), { say: '1 thing stops it', ready: false });
  assert.deepEqual(say(['video.format', 'fail'], ['privacy.text', 'fail'], ['captions.fit', 'warn']), { say: '2 things stop it, 1 more to look at', ready: false });
});

test('one thing that stops it is never "ready", whatever else holds, and no answer stands where nothing was checked', () => {
  for (const id of ['video.format', 'privacy.media', 'human.only', 'facts.page']) assert.equal(page([['video.format', 'pass'], [id, 'fail']]).model.verdict.ready, false, id);
  const none = page([], { qc: null });
  assert.equal(none.model.verdict, null);
  assert.doesNotMatch(none.markup, /Ready to post/);
});

test('the order on the page: the answer, what stops it, worth a look, look for yourself, passed', () => {
  const { markup } = page([['video.format', 'pass'], ['audio.silence', 'warn', GAP], ['audio.clipping', 'fail', 'Peak 0 dB.'], ['recording.quality', 'skipped', 'Not measured: the light on your face.']]);
  const at = ['rv-verdict', 'data-check="audio.clipping"', 'data-check="audio.silence"', 'class="rv-quiet"', 'rv-passed'].map((part) => markup.indexOf(part));
  assert.ok(at.every((i) => i >= 0), JSON.stringify(at));
  assert.deepEqual([...at].sort((a, b) => a - b), at);
  assert.match(markup, /<span class="rv-title">The sound crackles<\/span><span class="rv-reason">It is louder than a file can hold, so it breaks up\.<\/span>/);
});

test('what could not be measured is one quiet line: no warning, no box to tick, and not in the number', () => {
  const { model, markup } = page([['recording.quality', 'skipped', 'Not measured: the light on your face.']]);
  assert.equal(model.verdict.ready, true);
  assert.match(markup, /<p class="rv-quiet"><b>Look for yourself<\/b> Not measured: the light on your face\.<\/p>/);
  assert.doesNotMatch(markup, /data-check="recording\.quality"/);
  assert.equal(page([['recording.quality', 'pass', '']]).model.quiet, '');
});

test('a line leads to where it is put right: his recording to the sentence in Edit, a script to its script, pictures or captions', () => {
  const d = { item: { id: 'cnt_1' } };
  const to = (id, workshop, detail = '') => wayTo(d, { id, detail }, workshop)?.href ?? null;
  assert.equal(to('critic.word_ends', 'edit', 'Speech stops dead at 9.80 s (300 ms of speech, then silence).'), '#/edit/cnt_1?at=9.8');
  assert.equal(to('hook.length', 'edit'), '#/edit/cnt_1?at=0');
  assert.equal(to('captions.fit', 'edit', GAP), '#/edit/cnt_1');
  assert.equal(to('writing.rhythm', 'make'), '#/script/cnt_1');
  assert.equal(to('pages.highlights', 'make'), '#/make/cnt_1');
  assert.equal(to('captions.fit', 'make'), '#/captions/cnt_1?from=check');
  for (const workshop of ['edit', 'make']) assert.equal(to('title.keyword', workshop), '#/post/cnt_1');
  assert.equal(to('video.format', 'edit'), null, 'no screen can change it: no button that leads nowhere');
  assert.equal(to('video.format', 'make'), null);
  assert.equal(wayTo({}, { id: 'captions.fit' }, 'edit'), null);
});

test('his own checks have no way out, only their place in the video', () => {
  const { model } = page([['critic.cover', 'manual', 'Look at 5.00 s.']]);
  const mine = model.groups.find((g) => g.key === 'yours').checks[0];
  assert.equal(mine.to, undefined);
  assert.equal(mine.plays.length, 1);
});

// The made-up take of the editor's tests: its sentences start at 0, 1.88 and 3.84 s of the video; the second one is left out.
const doc = buildDoc({ pkg: PKG, take: TAKE, rules: RULES });
const about = outputClock(doc, { rules: RULES, speed: 1 });
const key = (n) => doc.lines[n].k;

test('the sentence that plays at a second, also at its very start and past the end', () => {
  const at = (t) => lineAt(doc, about, t)?.k;
  assert.deepEqual([0, 1.5, 1.88, 3.5, 3.82, 99].map(at), [0, 0, 2, 2, 3, 3].map(key));
  assert.equal(lineAt({ ...doc, lines: [doc.lines[1]] }, about, 1), null);
});

test('arriving in Edit: it opens the sentence, once more when the real times are there, and his first press ends it', () => {
  const [opened, seeks] = [[], []];
  let clock = null;
  const make = (at) => createArrival({ at, now: () => ({ doc, clock }), open: (k) => opened.push(k), seek: (t) => seeks.push(t) });
  const a = make('2');
  a.look();
  assert.deepEqual(opened, [], 'nothing to open before the edit is there');
  clock = about;
  a.look();
  clock = { ...about, about: false };
  a.look();
  a.look();
  assert.deepEqual(opened, [key(2), key(2)], 'the guess, then the real times, then never again');
  assert.equal(seeks[0], takeTime(about)(2), 'the player stands at that second of his recording');
  const b = make('1');
  b.end();
  b.look();
  for (const odd of [undefined, '', 'x', '-1', 'Infinity']) make(odd).look();
  assert.equal(opened.length, 2, 'no address, or a wrong one: Edit opens as always');
});

test('a change of his that waits is not in this video: "Ready to post" says so', () => {
  const { model, markup } = page([['video.format', 'pass']], { editWaits: { rev: 3 } });
  assert.deepEqual(model.verdict, { say: 'Ready to post, without your last change', ready: true });
  assert.match(markup, /<h2 class="rv-verdict">Ready to post, without your last change<\/h2>/);
});

test('never "Ready to post" on a report that failed: private words on screen wait for his look, or no check is named', () => {
  const NOT_YET = { say: 'Not ready yet: see what Approve asks for', ready: false };
  const failed = (checks) => ({ qc: { id: 'q', render_id: 'r1', result: 'fail', checks: checks.map(([id, status]) => ({ id, status, detail: '', label: '' })) } });
  const screens = page([], { ...failed([['video.format', 'pass'], ['privacy.media', 'fail']]), qcAccept: { renderId: 'r1', privacy: { finding: 'f', groups: [{ key: 'a1' }] } } });
  assert.deepEqual(screens.model.verdict, NOT_YET);
  assert.doesNotMatch(screens.markup, /Ready to post|found nothing wrong/);
  assert.deepEqual(page([], failed([['video.format', 'pass']])).model.verdict, NOT_YET);
  assert.deepEqual(page([], { ...failed([['video.format', 'pass']]), editWaits: { rev: 1 } }).model.verdict, NOT_YET);
});

test('no way out where nothing can be changed: a finished video from outside the app, and one that is posted', () => {
  const to = (more, workshop, id = 'captions.fit') => wayTo({ item: { id: 'c1', state: 'review_required' }, ...more }, { id }, workshop)?.href ?? null;
  for (const id of ['captions.fit', 'pages.highlights', 'hook.length']) {
    assert.ok(to({}, 'make', id), id);
    assert.equal(to({ keepsFinishedReel: true }, 'make', id), null, id);
    assert.equal(to({ finishedVideo: true }, 'make', id), null, id);
  }
  assert.equal(to({ finishedVideo: true }, 'make', 'title.keyword'), '#/post/c1', 'the words of the post are not in the file');
  assert.ok(to({}, 'edit'));
  assert.equal(to({ item: { id: 'c1', state: 'published' } }, 'edit'), null);
  const noWords = { files: 2, names: ['b.mp4'] };
  assert.match(page([['video.format', 'pass']], { noWords }).markup, /Open Edit/);
  assert.doesNotMatch(page([['video.format', 'pass']], { noWords, item: { id: 'cnt_1', title: 'Made up', state: 'published', current_version_id: 'v1' }, posts: [{ id: 'p1', platform: 'youtube', state: 'published' }] }).markup, /Open Edit|Open it in Edit/);
});
