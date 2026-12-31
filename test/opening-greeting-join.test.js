// What he hears with "Skip the greeting too" is what the video will be: the plan of the openings route, against the clip the join job makes of the
// version saved after "Use", both through the app's own routes, with real FFmpeg on a made-up recording.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createRouter, fail } from '../src/web/http.js';
import { registerEditor } from '../src/web/api-editor.js';
import { registerEditorPlan } from '../src/web/api-editor-plan.js';
import { joinPlannedTakes } from '../src/content/takes-job.js';
import { ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { takeLevels } from '../src/edit/levels.js';
import { parseJson } from '../src/core/util.js';
import { recordedVideo, saidAs, sentences, takeFile } from './real-clock-helpers.js';

const FRAME = 1 / 30;
const near = (a, b, what) => assert.ok(Math.abs(a - b) <= FRAME + 1e-6, `${what}: ${a} s, not ${b} s`);
/** Two takes: a greeting that is a sentence of its own, then one that starts the next sentence, and the result in the second take. */
const TAKES = [
  ['Hello dosto', 'namaste ji, meri dukaan ka hisaab roz gadbad hota tha', 'printer subah chalta hi nahi tha'],
  ['maine purani machine ko saaf kiya', 'yeh dekho poora hisaab ek minute mein ban gaya', 'naya board kal yahan laga diya'],
].map((list) => saidAs(sentences(list, 1.2)));

/** One call of a route of the app: the data it answers, or the test fails with its refusal. */
async function call(router, method, path, body) {
  const url = new URL(`http://127.0.0.1${path}`);
  const found = router.match(method, url.pathname);
  const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), { method, headers: { 'content-type': 'application/json' } });
  const reply = {};
  const res = { setHeader() {}, writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  try { await found.handler(req, res, found.params, url); } catch (err) { fail(res, err); }
  assert.equal(reply.status, 200, `${method} ${path}: ${JSON.stringify(reply.body)}`);
  return reply.body.data;
}

test('the preview without the greeting is the joined clip: length, parts and every word, within one frame', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 600_000 }, async () => {
  const files = [];
  for (const s of TAKES) files.push(await takeFile(s));
  const v = recordedVideo(TAKES, { files, settings: { hardware: { x264Preset: 'ultrafast' } } });
  const router = createRouter();
  registerEditor(router, { db: v.db, getSettings: () => v.settings });
  registerEditorPlan(router, { db: v.db, getSettings: () => v.settings }); // the levels are read from the take files, as the join reads them
  const at = `/api/content/${v.id}/editor`;
  const draft = await call(router, 'GET', at);

  const list = await call(router, 'GET', `${at}/openings?rev=${draft.rev}&plan=result&skip=1`);
  const { greeting } = list.openings.find((o) => o.key === 'result');
  assert.equal(greeting.words.replace(/\s+/g, ' '), 'Hello dosto. namaste ji,');
  const { plan, command } = greeting;
  const used = await call(router, 'POST', `${at}/command`, { rev: draft.rev, command });
  const { version } = await call(router, 'POST', `${at}/apply`, { rev: used.rev });
  const { assetId } = await joinPlannedTakes({ db: v.db, settings: v.settings, contentId: v.id, editorVersionId: version.id });
  const clip = v.db.get('SELECT * FROM assets WHERE id = ?', assetId);
  const { joinedFrom, transcript } = parseJson(clip.meta_json, {});

  near(plan.seconds, joinedFrom.segments.reduce((n, s) => n + s.frames, 0) / 30, 'the length');
  near(plan.seconds, Number((await probe(clip.path)).streams.find((s) => s.codec_type === 'video').duration), 'the length of the file');
  assert.deepEqual(plan.pieces.map((p) => p.takeId), joinedFrom.segments.map((s) => s.takeId), 'the parts, in order');
  plan.pieces.forEach((p, i) => { near(p.in, joinedFrom.segments[i].in, `part ${i} starts`); near(p.out, joinedFrom.segments[i].out, `part ${i} ends`); });
  const placed = plan.takes.flatMap(({ id, starts, ends }) => starts.flatMap((start, i) => (start === null ? [] : [{ text: v.said[id].words[i].text, start, end: ends[i] }]))).sort((a, b) => a.start - b.start);
  assert.deepEqual(placed.map((w) => w.text), transcript.words.map((w) => w.text), 'every word of the clip');
  placed.forEach((w, i) => { near(w.start, transcript.words[i].start, `"${w.text}" starts`); near(w.end, transcript.words[i].end, `"${w.text}" ends`); });
  assert.deepEqual(placed.slice(0, 2).map((w) => w.text), ['yeh', 'dekho'], 'the result is first');
  assert.ok(!placed.some((w) => /^(hello|namaste|ji,?)$/i.test(w.text)), 'and no word of the greeting is in it');
  assert.ok(placed.some((w) => w.text === 'meri'), 'the sentence after the greeting is');
  // The sound of the clip agrees: nothing sounds between two words that the plan does not have there.
  const levels = await takeLevels(clip.path);
  const sounding = levels.reduce((n, db) => n + (db > -30 ? 1 : 0), 0) / 100;
  const planned = placed.reduce((n, w) => n + (w.end - w.start), 0);
  assert.ok(Math.abs(sounding - planned) <= 0.05 * placed.length, `${sounding} s of sound for ${planned} s of words`);
});
