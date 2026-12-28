// Edit while the app makes this video: a line says so, a change he makes is kept as always, and "Next: Check" opens Check or answers in one plain line that
// leads there. The watcher alone, the REAL Edit route on a stand-in page, and the real server's refusal. No browser.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { WAIT_MS } from '../public/v5/core/press-guard.js';
import { createMaking } from '../public/v5/features/edit/making.route.js';
import { bandsView } from '../public/v5/features/edit/edit.view.js';
import { MAKING } from '../public/v5/strings/en.making.js';
import { applyEditorDraft, commandEditorDraft } from '../src/content/edit-drafts.js';
import { enqueue } from '../src/jobs/queue.js';
import { recordingVideo } from './editor-ai-pass-helpers.js';
import { open, settle } from './v5-edit-route-kit.js';

const W = MAKING.edit;
const REFUSAL = Object.freeze({ code: 'conflict', message: 'This video still has an edit or render in progress', hint: 'Wait for that job to finish before applying this draft. Your draft stays saved.' });

/** The app's jobs poller and the video as the server has it now. */
function watch(state) {
  const h = { state, reads: 0, drawn: 0, listen: null, down: false };
  const stop = new AbortController();
  const api = async () => { h.reads += 1; if (h.down) throw new Error('offline'); return { making: h.state && { state: h.state } }; };
  h.mk = createMaking({ api, id: 'cnt 1', jobs: { subscribe: (fn) => { h.listen = fn; return () => { h.listen = null; }; } }, signal: stop.signal, changed: () => { h.drawn += 1; } });
  h.tick = async (...list) => { h.listen?.({ type: 'tick', jobs: list.map((status, i) => ({ id: `j${i}`, status, contentId: h.of ?? 'cnt 1' })) }); await settle(); };
  h.leave = () => stop.abort();
  return h;
}

test('the line is there while the app makes the video, and gone when it is done, without a reload', async () => {
  const h = watch('making');
  assert.equal(h.mk.line(), null);
  h.mk.take({ making: { state: 'making' } });
  assert.deepEqual([h.mk.line(), h.drawn], [{ text: W.now, href: '#/review/cnt%201', refused: false }, 1]);
  await h.tick('running');
  await h.tick('running');
  assert.deepEqual([h.reads, h.drawn], [1, 1], 'read again only when the work of the app moved');
  h.state = 'made';
  await h.tick();
  assert.deepEqual([h.mk.line(), h.drawn], [null, 2]);
  h.state = 'making';
  await h.tick('queued');
  assert.equal(h.mk.line().text, W.now, 'it began while he was here');
  h.leave();
  assert.equal(h.listen, null);
});

test('work on another video is none of its business: nothing is read', async () => {
  const h = watch('making');
  h.of = 'cnt_2';
  await h.tick('running');
  await h.tick();
  assert.deepEqual([h.reads, h.mk.line()], [0, null]);
});

test('a look that got lost is made again at the next one', async () => {
  const h = watch('making');
  h.down = true;
  await h.tick('running');
  h.down = false;
  await h.tick('running');
  assert.deepEqual([h.reads, h.mk.line().text], [2, W.now]);
});

test('the work began and ended between two looks at the list of jobs: the line goes all the same', async () => {
  const h = watch('making');
  await h.tick();
  h.mk.take({ making: { state: 'making' } });
  h.state = 'made';
  await h.tick();
  assert.equal(h.mk.line(), null);
  await h.tick();
  assert.equal(h.reads, 1, 'and nothing is read while there is no line');
});

test('the refusal of the real server is known, and only that one', () => {
  const h = watch('making');
  const v = recordingVideo();
  const [line] = v.base.package.takePlan.lines.filter((l) => l.status === 'kept');
  const { rev } = commandEditorDraft(v.db, v.id, v.draft.rev, { type: 'line.decision', lineId: line.id, decision: 'drop' });
  enqueue(v.db, { type: 'content.render', payload: { contentId: v.id } });
  let refusal = null;
  try { applyEditorDraft(v.db, v.settings, v.id, rev, { make: 'full' }); } catch (err) { refusal = err; }
  assert.equal(h.mk.refused(refusal), true);
  assert.deepEqual(h.mk.line(), { text: W.notNow, href: '#/review/cnt%201', refused: true });
  const other = watch(null);
  assert.equal(other.mk.refused(Object.assign(new Error('This edit changed in another window'), { status: 409 })), false);
  assert.equal(other.mk.line(), null);
});

test('the answer to Next goes away with the work it was about', async () => {
  const h = watch('making');
  h.mk.refused(Object.assign(new Error(REFUSAL.message), { status: 409 }));
  h.state = 'made';
  await h.tick();
  assert.equal(h.mk.line(), null);
});

test('the words: one line with the way to Check, no word of the builder', () => {
  const band = (refused) => String(bandsView({ making: { text: refused ? W.notNow : W.now, href: '#/review/a', refused } }));
  const row = (kind, icon) => new RegExp(`<div class="band-row ${kind}"><svg[^>]*><use href="#i-${icon}"/></svg><span><b>([^<]*)</b></span><a class="btn sm" href="#/review/a">See how far it is</a></div>`); // the icon: without one a phone puts the button beside the words, off the screen
  assert.equal(row('warn', 'film').exec(band(false))?.[1], 'The app is making your video. What you change now is saved, but it is not in that video.');
  assert.match(row('block', 'warn').exec(band(true))?.[1] ?? '', /When it is ready, press Next: Check again\.$/);
  assert.doesNotMatch(band(false) + band(true), /\bjobs?\b|render|draft|version/i);
});

/** The screen on a video that the server says is being made. */
const video = (making) => ({ item: { id: 'cnt_1', title: 'My recording', language: 'hinglish', current_version_id: 'ver_2', targetPlatforms: ['instagram'] }, version: { id: 'ver_2', package: null }, versions: [], approvals: [], posts: [], making });
const reads = (making) => ({ '/api/content/cnt_1': () => ({ ...video(making), version: { id: 'ver_2', package: { generation: { method: 'manual', provider: 'recording' } } } }) });

test('Edit of a video that is being made: the line stands above the edit; his change is saved; Next says that it is not in that video', async (t) => {
  const p = await open(t, { reads: reads({ state: 'making', steps: [] }) });
  assert.match(p.shown('#e-bands'), /The app is making your video\./);
  await p.click({ w: '3' });
  assert.deepEqual(p.writes.map((w) => w.path.split('/').pop()), ['command'], 'saved as always');
  p.refuseWrites(409, REFUSAL);
  await p.click({}, { id: 'e-next' });
  assert.match(p.shown('#e-bands'), /When it is ready, press Next: Check again\./);
  assert.doesNotMatch(p.shown('#e-head') + p.shown('#e-top') + p.shown('#e-bands'), /in progress|Wait for that job|class="say bad"/);
  assert.notEqual(globalThis.window.location.hash, '#/review/cnt_1');
  p.allowWrites();
  await new Promise((resolve) => { setTimeout(resolve, WAIT_MS + 50); }); // sooner it is a double press
  await p.click({}, { id: 'e-next' });
  assert.equal(globalThis.window.location.hash, '#/review/cnt_1', 'and it goes on when the app is done');
});

test('Edit with no change while the video is being made: Next opens Check', async (t) => {
  const p = await open(t, { reads: reads({ state: 'making', steps: [] }) });
  await p.click({}, { id: 'e-next' });
  assert.equal(globalThis.window.location.hash, '#/review/cnt_1');
});
