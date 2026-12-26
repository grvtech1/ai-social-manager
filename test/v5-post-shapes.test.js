// Row 5.19: a square or a wide copy of the finished video (features/post/shapes.*.js). A file for him: it is never posted and his OK does not
// cover it. Read when he opens the part, made by one press, looked at every 5 s while it is made. Made-up answers, no network, no video.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileName, makeBody, shapesModel } from '../public/v5/features/post/shapes.model.js';
import { shapesView } from '../public/v5/features/post/shapes.view.js';
import { createShapesWire } from '../public/v5/features/post/shapes.wire.js';
import { CHECK_POST } from '../public/v5/strings/en.check-post.js';
import { open as openPage, videoWith, ID } from './v5-post-actions-rig.mjs';

const T = CHECK_POST.shapes;
const PATH = `/api/content/${ID}/editor/delivery`;
const out = (aspectRatio, over = {}) => ({ aspectRatio, current: true, versionId: 'v2', renderId: 'r1', videoUrl: `/files/exports/x/${aspectRatio === '1:1' ? 'a' : 'b'}/delivery.mp4`, srtUrl: '/files/exports/x/a/captions.srt', vttUrl: '/files/exports/x/a/captions.vtt', ...over });
const answer = (jobs = [], outputs = []) => ({ versionId: 'v2', render: { id: 'r1', videoSha256: 'f'.repeat(64), seconds: 48 }, jobs, outputs });
const job = (aspectRatio, status) => ({ id: `job-${aspectRatio}`, status, aspectRatio, last_error: status === 'failed' ? 'C:/secret/place failed' : null, result: null });
const model = (a, title = 'Voice notes: 3 steps?') => shapesModel(a, { title, words: T.names });
const states = (a) => model(a).rows.map((r) => r.state);

test('each shape says where it stands; a copy of an older video does not count', () => {
  assert.deepEqual(states(answer()), ['none', 'none']);
  assert.deepEqual(states(answer([job('16:9', 'queued'), job('1:1', 'running')])), ['working', 'waiting']);
  assert.deepEqual(states(answer([job('1:1', 'paused'), job('16:9', 'failed')])), ['waiting', 'failed']);
  assert.deepEqual(states(answer([job('1:1', 'running'), job('1:1', 'failed')])), ['working', 'none'], 'the newest try counts');
  assert.deepEqual(states(answer([job('1:1', 'succeeded')], [out('1:1')])), ['ready', 'none']);
  assert.deepEqual(states(answer([job('1:1', 'succeeded')], [out('1:1', { current: false })])), ['none', 'none']);
  assert.deepEqual(states(answer([job('1:1', 'succeeded')], [out('1:1', { videoUrl: 'https://elsewhere.example/a.mp4' })])), ['none', 'none']);
  for (const odd of [null, {}, { jobs: 'x', outputs: 5 }]) assert.deepEqual([states(odd), model(odd).canMake, model(odd).busy], [['none', 'none'], false, false]);
  assert.equal(model(answer([job('1:1', 'queued')])).busy, true);
});

test('a finished copy has its video and its own caption files, named after the video', () => {
  const [square] = model(answer([], [out('1:1')])).rows;
  assert.deepEqual(square.files.map((f) => [f.key, f.name]), [['video', 'Voice notes 3 steps square.mp4'], ['srt', 'Voice notes 3 steps square.srt'], ['vtt', 'Voice notes 3 steps square.vtt']]);
  assert.deepEqual(model(answer([], [out('16:9', { srtUrl: null, vttUrl: null })])).rows[1].files.map((f) => f.key), ['video']);
  assert.equal(fileName('<a/b>\\c:*?"|', 'wide'), 'a b c wide');
  assert.equal(fileName('', 'wide'), 'wide');
  assert.equal(fileName('x'.repeat(200), 'wide').length, 65);
});

test('the body is exactly what the laptop takes', () => {
  const taken = fs.readFileSync(new URL('../src/web/api-editor-delivery.js', import.meta.url), 'utf8').match(/readJson\(req, 4096\), \[([^\]]*)\]/)[1].match(/\w+/g);
  assert.deepEqual(Object.keys(makeBody(answer(), '1:1')), taken);
  assert.deepEqual(makeBody(answer(), '16:9'), { versionId: 'v2', renderId: 'r1', aspectRatio: '16:9' });
});

test('markup: what a copy is, one button for each shape, never a way to post it', () => {
  const m = String(shapesView(model(answer())));
  assert.match(m, /Nothing is cut off\. The app never posts a copy and your OK does not cover it/);
  assert.match(m, /<b>Wide<\/b> for LinkedIn or a website/);
  assert.deepEqual([...m.matchAll(/data-shape="([^"]+)"/g)].map((x) => x[1]), ['1:1', '16:9']);
  const ready = String(shapesView(model(answer([job('16:9', 'failed')], [out('1:1')]))));
  assert.match(ready, /<a class="tlink" href="\/files\/exports\/x\/a\/delivery\.mp4" download="Voice notes 3 steps square\.mp4" aria-label="Video: Square">Video<\/a>/);
  assert.match(ready, /The last try did not work\.<\/span><button [^>]*data-shape="16:9"[^>]*>Try again</);
  assert.doesNotMatch(ready, /secret|data-shape="1:1"/);
  assert.match(String(shapesView(model({ ...answer(), render: null }))), /could not be found, so no copy can be made/);
});

test('the phone downloads what is ready and is told where a copy is made', () => {
  const m = String(shapesView(model(answer([], [out('1:1')])), { laptop: false }));
  assert.match(m, /A copy is made on the laptop/);
  assert.match(m, /delivery\.mp4/);
  assert.doesNotMatch(m, /<button/);
});

/** The folded part with its two places, a stand-in laptop and timers the test turns. */
function rig({ canWrite = true, reply = answer(), post = () => ({}) } = {}) {
  let onToggle = null;
  const part = { hidden: true, open: false, addEventListener: (type, fn) => { onToggle = fn; } };
  const places = { '#p-shapes': part, '#p-shapes-body': { innerHTML: '', querySelector: () => null }, '#p-shapes-say': { textContent: '', className: '' } };
  const server = { reply, post };
  const calls = [];
  let set = null;
  const st = { canWrite, raw: { detail: { item: { state: 'approved' } } }, data: { title: 'Voice notes', renderId: 'r1', videoUrl: '/files/a.mp4' } };
  const wire = createShapesWire({
    id: ID, $: (sel) => places[sel], here: () => true, state: () => st, allow: () => true, restore: () => {},
    api: async (method, path, body) => { calls.push([method, path, body]); if (method === 'POST') return server.post(body); if (!server.reply) throw new Error('down'); return server.reply; },
    timers: { set: (fn, ms) => { set = { fn, ms }; return set; }, clear: (h) => { if (set === h) set = null; } },
  });
  const settled = () => new Promise((resolve) => { setImmediate(() => setImmediate(resolve)); });
  const turn = async (on) => { part.open = on; onToggle(); await settled(); };
  wire.afterLoad();
  return {
    wire, part, server, calls, st, unfold: () => turn(true), fold: () => turn(false), wait: () => set?.ms ?? null,
    tick: async () => { const { fn } = set; set = null; fn(); await settled(); },
    make: async (shape) => { wire.onClick({ dataset: { shape } }); await settled(); },
    html: () => places['#p-shapes-body'].innerHTML, said: () => places['#p-shapes-say'].textContent, posts: () => calls.filter(([m]) => m === 'POST').map(([, , body]) => body),
  };
}

test('nothing is read before he opens the part; it is away without a finished video', async () => {
  const p = rig();
  assert.equal(p.part.hidden, false);
  assert.deepEqual(p.calls, []);
  await p.unfold();
  assert.deepEqual(p.calls, [['GET', PATH, undefined]]);
  assert.equal(p.said(), '');
  assert.equal(p.wait(), null, 'nothing is being made: no more looks');
  p.st.data = { ...p.st.data, renderId: null };
  p.wire.afterLoad();
  assert.equal(p.part.hidden, true);
  p.st.data = { ...p.st.data, renderId: 'r1' };
  p.st.raw = { detail: { item: { state: 'rejected' } } };
  p.wire.afterLoad();
  assert.equal(p.part.hidden, true, 'a rejected video has nothing to set up');
});

test('one press makes the copy; it is looked at every 5 s until it is there, and said once', async () => {
  const p = rig();
  await p.unfold();
  p.server.post = () => { p.server.reply = answer([job('1:1', 'running')]); return {}; };
  await p.make('1:1');
  assert.deepEqual(p.posts(), [{ versionId: 'v2', renderId: 'r1', aspectRatio: '1:1' }]);
  assert.equal(p.said(), T.started);
  assert.match(p.html(), /Being made/);
  assert.equal(p.wait(), 5000);
  await p.tick();
  assert.equal(p.wait(), 5000);
  p.server.reply = answer([job('1:1', 'succeeded')], [out('1:1')]);
  await p.tick();
  assert.equal(p.said(), 'Square copy: ready to download.');
  assert.match(p.html(), /delivery\.mp4/);
  assert.equal(p.wait(), null);
  assert.equal(p.posts().length, 1);
});

test('the same video and shape comes back at once', async () => {
  const p = rig();
  await p.unfold();
  p.server.post = () => { p.server.reply = answer([job('16:9', 'succeeded')], [out('16:9')]); return {}; };
  await p.make('16:9');
  assert.equal(p.said(), 'Wide copy: ready to download.');
  assert.equal(p.wait(), null);
});

test('it could not be made, was refused, or no answer came: each says what happened and what to do', async () => {
  const p = rig({ reply: answer([job('1:1', 'running')]) });
  await p.unfold();
  p.server.reply = answer([job('1:1', 'failed')]);
  await p.tick();
  assert.equal(p.said(), 'Square copy: it could not be made. Nothing else changed. Press Try again.');
  p.server.post = () => { throw Object.assign(new Error('The full render changed'), { status: 409, code: 'conflict', hint: 'Choose the latest one.' }); };
  await p.make('1:1');
  assert.equal(p.said(), 'The copy was not started. The full render changed. Choose the latest one.');
  p.server.post = () => { throw Object.assign(new Error('Failed to fetch'), { status: 0 }); };
  await p.make('1:1');
  assert.equal(p.said(), T.lost);
});

test('a read that fails says so when there is nothing to show; while a copy is made the next look tells', async () => {
  const p = rig({ reply: null });
  await p.unfold();
  assert.equal(p.said(), T.unread);
  await p.fold();
  p.server.reply = answer([job('1:1', 'running')]);
  await p.unfold();
  assert.equal(p.said(), '');
  p.server.reply = null;
  await p.tick();
  assert.equal(p.said(), '');
  assert.match(p.html(), /Being made/);
  assert.equal(p.wait(), 5000);
});

test('the looks end: after ten minutes, when he folds the part, and when he leaves the page', async () => {
  const p = rig({ reply: answer([job('1:1', 'running')]) });
  await p.unfold();
  for (let i = 0; i < 119; i += 1) await p.tick();
  assert.equal(p.wait(), 5000);
  await p.tick();
  assert.equal(p.wait(), null);
  assert.equal(p.said(), T.slow);
  await p.fold();
  await p.unfold();
  assert.equal(p.wait(), 5000);
  await p.fold();
  assert.equal(p.wait(), null);
  await p.unfold();
  p.wire.stop();
  assert.equal(p.wait(), null);
});

test('on the real page: the part is there, asks nothing by itself, and a press sends the copy only', async (t) => {
  const p = await openPage(t, { video: videoWith(), answers: { [PATH]: answer() } });
  assert.equal(p.at('#p-shapes').hidden, false);
  assert.equal(p.reads(PATH), 0);
  p.at('#p-shapes').open = true;
  p.at('#p-shapes').emit('toggle', {});
  await p.click({ plan: 'where' }); // lets the read end
  assert.match(p.html('#p-shapes-body'), /data-shape="16:9"/);
  p.server.answers = { [PATH]: answer([job('16:9', 'succeeded')], [out('16:9')]) };
  await p.click({ shape: '16:9' });
  assert.deepEqual(p.writes(), [{ method: 'POST', path: PATH, body: { versionId: 'v2', renderId: 'r1', aspectRatio: '16:9' } }]);
  assert.equal(p.text('#p-shapes-say'), 'Wide copy: ready to download.');
});
