// Check while there is no finished video to check: the markup of the card, and which page Check is then. Pure: no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { reviewView } from '../public/v5/features/review/review.view.js';
import { makingPage } from '../public/v5/features/review/making.model.js';
import { makingView } from '../public/v5/features/review/making.view.js';
import { MAKING as M } from '../public/v5/strings/en.making.js';
import { REMAKE } from '../public/v5/strings/en.remake.js';

const steps = [{ id: 'edit', state: 'done' }, { id: 'join', state: 'running', seconds: 20, about: 30 }, { id: 'video', state: 'later', about: 104 }, { id: 'check', state: 'later', about: 19 }];
const making = (over = {}) => ({ state: 'making', steps, seconds: 50, where: 'laptop', ahead: 0, paused: false, stop: null, ...over });
const joinIs = (join) => steps.map((s) => (s.id === 'join' ? { id: 'join', about: 30, ...join } : s));
const FAILED = making({ state: 'failed', steps: joinIs({ state: 'failed', why: 'x' }) });
const recording = { generation: { method: 'manual', provider: 'recording' } };
const detail = (over = {}) => ({ item: { id: 'cnt_1', title: 'My <video>', language: 'hinglish', state: 'scripted', current_version_id: 'v2' }, version: { id: 'v2', version_no: 2, package: recording }, render: null, qc: null, approvals: [], posts: [], urls: {}, making: making(), ...over });
const page = (over) => String(reviewView(reviewModel(detail(over), { now: 0, tz: 'Asia/Kolkata' }), { slots: [] }));
const card = (m, ui) => String(makingView(makingPage({ item: { id: 'cnt_1' }, making: m }), ui));

test('Check of a video that is being made: the place for the card, what is useful while he waits, and no dead end', () => {
  for (const m of [making(), FAILED, making({ state: 'notMade', steps: joinIs({ state: 'later' }) })]) {
    const { state } = m;
    const out = page({ making: m });
    assert.match(out, /<div data-making><\/div>/, state);
    assert.match(out, /data-seen/, 'Have I shown this before? stays');
    assert.match(out, /data-facts/, 'Facts you said stays');
    assert.doesNotMatch(out, /not ready to review yet|could not be made|data-remake-panel|rv-early/, state);
  }
  for (const m of [{ state: 'needs', needs: 'recording' }, { state: 'busy', doing: 'takes.transcribe', work: { state: 'running', seconds: 1 }, ahead: 0, paused: false }]) assert.match(page({ making: m }), /<div data-making><\/div>/);
});

test('the step bar ticks what is done and links his edit, as on Edit and Record', () => {
  const out = page();
  assert.equal(out.match(/class="st done"/g).length, 3, 'Script, Make or Record, Edit');
  assert.match(out, /<li class="st done"><a class="st-link" href="#\/edit\/cnt_1">[\s\S]*?<span>Edit<\/span>/);
  assert.match(out, /<li class="st now" aria-current="step"><b>4<\/b><span>Check<\/span>/);
});

test('an edited video with an old post that went wrong shows how far the new one is, not only where the old one stands', () => {
  const posts = [{ id: 'p1', platform: 'instagram', state: 'failed', version_id: 'v1' }];
  assert.match(page({ posts }), /<div data-making><\/div>/);
  assert.doesNotMatch(page({ posts, making: null }), /data-making/);
});

test('a finished video, one in review and an approved one have the page they always had', () => {
  const item = (state) => ({ ...detail().item, state });
  assert.doesNotMatch(page({ item: item('review_required'), making: making() }), /data-making/, 'made again while he looks at the older one: its own panel says so');
  assert.doesNotMatch(page({ item: item('approved'), making: null }), /data-making/);
  assert.match(page({ item: item('rendered'), making: null }), /data-remake-panel/);
});

test('the video is there: the strip that said "being made" says so, once, in the same place, and the player stands under it', () => {
  const done = { ...detail(), item: { ...detail().item, state: 'review_required' }, render: { status: 'succeeded', id: 'r1' }, urls: { video: '/files/m/file.mp4' }, making: null };
  const view = (ready) => String(reviewView(reviewModel(done, { now: 0, tz: 'Asia/Kolkata' }), { slots: [], ready }));
  const out = view(true);
  assert.match(out, /<div class="phead"><h2 id="rv-notice" tabindex="-1">Your video is ready\. Watch it once with sound\.<\/h2><\/div>[\s\S]*class="review-video"/);
  assert.equal(out.match(/with sound/g).length, 1);
  assert.match(view(false), /<h2 tabindex="-1">Watch once with sound<\/h2>/);
  assert.doesNotMatch(view(false), /Your video is ready/);
});

test('the card while it is made: the strip, the list with its marks, the places for the time, and the ways on', () => {
  const out = card(making({ stop: 'job_1' }), { picture: { title: 'My <video>', lang: 'hi-Latn', coverUrl: '', frameUrl: '/api/x.jpg' } });
  assert.match(out, /<div class="phead"><h2[^>]*tabindex="-1"[^>]*>Your video is being made<\/h2>/);
  assert.match(out, /<ol class="mv-steps" aria-label="What the app does">/);
  assert.match(out, /<li class="mv-row is-done">[\s\S]*?<span class="sr">Done:<\/span>[\s\S]*?Your edit is saved/);
  assert.match(out, /<li class="mv-row is-now" aria-current="step">[\s\S]*?Joining your takes[\s\S]*?data-mv="now"/);
  assert.match(out, /<li class="mv-row is-next">[\s\S]*?Making the picture and sound[\s\S]*?about 1 min 40 s/);
  assert.match(out, /data-mv="ready"/);
  assert.match(out, /<a class="btn" href="#\/edit\/cnt_1"[^>]*>Open the Edit screen<\/a>/);
  assert.match(out, /<button type="button" class="btn" data-mv-do="stop"[^>]*>Stop<\/button>/);
  assert.match(out, /<img src="\/api\/x\.jpg" alt=""/);
  assert.doesNotMatch(out, /style=|class="btn k"|<video>/, 'nothing to press while it works, and his title is escaped');
  assert.doesNotMatch(card(making()), /data-mv-do="stop"/);
});

test('no picture: its title on paper; not known yet: an empty print keeps the place', () => {
  assert.match(card(making()), /<div class="mv-print hf" aria-hidden="true"><\/div>/);
  assert.match(card(making(), { picture: { title: 'My <video>', lang: 'hi-Latn', coverUrl: '', frameUrl: '' } }), /class="mv-print hf paper nopic"[^>]*><span class="pt" aria-hidden="true" lang="hi-Latn">My &lt;video&gt;<\/span>/);
});

test('it failed: the step, the reason, one black button and the way back to Edit', () => {
  const out = card(FAILED);
  assert.match(out, /<li class="mv-row is-bad">[\s\S]*?Joining your takes[\s\S]*?It stopped here/);
  assert.match(out, /The reason is not clear\./);
  assert.match(out, /<button type="button" class="btn k" data-mv-do="go"[^>]*>Make it again<\/button>/);
  assert.match(out, /href="#\/edit\/cnt_1"/);
  assert.doesNotMatch(out, /data-mv="now"|about 1 min/);
});

test('paused background work: the headline, the sentence, and the black button that leads to the switch', () => {
  const out = card(making({ paused: true, stop: 'job_1', steps: joinIs({ state: 'waiting' }) }));
  assert.match(out, />Making your video is paused<\/h2>[\s\S]*Background work is paused\. Nothing runs until you switch it back on\./);
  assert.match(out, /<li class="mv-row is-wait" aria-current="step">/);
  assert.deepEqual(out.match(/class="btn[^>]*>[^<]*/g).map((b) => [b.startsWith('class="btn k"'), b.split('>')[1]]), [[true, 'Open Stop and pause'], [false, 'Open the Edit screen'], [false, 'Stop']]);
});

test('the question before it starts: every sentence, the yes in the words of the button, and Go back; the other buttons wait', () => {
  const m = making({ state: 'notMade' });
  const out = card(m, { ask: [REMAKE.paid, REMAKE.autoOn] });
  assert.equal(out.match(/class="confirm"/g).length, 1);
  assert.ok(out.includes('That costs credits again.') && out.includes('Auto publishing is on.'));
  assert.match(out, /data-mv-do="yes"[^>]*>Make the video<\/button><button type="button" class="btn sm" data-mv-do="no"[^>]*>Go back<\/button>/);
  assert.doesNotMatch(out, /data-mv-do="go"/);
  assert.match(card(m, { busy: true }), /<button type="button" class="btn k" data-mv-do="go"[^>]*aria-disabled="true" aria-busy="true">Starting<\/button>/);
  assert.match(card(m, { error: M.notStarted }), /<p class="say bad" role="alert">It did not start\. Press the button again\.<\/p>/);
});

test('something comes first: one black button that leads there, and no second one', () => {
  const out = card({ state: 'needs', needs: 'plan' });
  assert.match(out, /<a class="btn k" href="#\/plan\/cnt_1"[^>]*>See the picture plan<\/a>/);
  assert.equal(out.match(/class="btn/g).length, 1);
});
