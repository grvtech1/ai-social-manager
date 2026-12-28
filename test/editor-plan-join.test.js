// The plan the Edit screen asks for is the joined clip, with real FFmpeg on a made-up recording of three small takes: long pauses, sounds nobody
// transcribed, cuts inside a sentence and between two, a faster part and a moved point. Its length, its parts and every word stand where the
// clip has them, within one frame, and where the sound of the clip really has them.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { takeLevels } from '../src/edit/levels.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { joinPlannedTakes } from '../src/content/takes-job.js';
import { editorPlan } from '../src/content/editor-plan.js';
import { newId, parseJson } from '../src/core/util.js';
import { recordedVideo, saidAs, sentences } from './real-clock-helpers.js';

const FRAME = 1 / 30;
const TAKES = [
  ['aaj dukaan 0.5 ke ek aaa kaam ki baat', 'roz subah printer 0.55 saaf karna zaroori'],
  ['grahak ko paisa 0.3 wapas turant milta', 'invoice yahan aaa se seedha nikalta'],
  ['naya board kal 0.55 yahan laga diya', 'chai garam rakhna 0.5 mat bhoolo', 'agle hafte phir 0.4 milenge dosto'],
];

/** A tiny take: a test picture, a tone exactly where he makes a sound. */
async function takeFile({ sounds, end }) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `${newId('take')}.mp4`);
  const on = sounds.map(([from, to]) => `between(t,${from},${to})`).join('+');
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=180x320:rate=30:duration=${end + 1}`, '-f', 'lavfi', '-i', `aevalsrc='0.4*sin(2*PI*330*t)*(${on})':s=48000:d=${end + 1}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '2', '-c:a', 'aac', '-shortest', file], { timeoutMs: 120_000 });
  return file;
}

/** When a tone starts at or after `t` (s), from 10 ms levels. */
const onset = (levels, t) => {
  for (let k = Math.max(0, Math.round(t * 100)); k < levels.length; k += 1) if (levels[k] > -30) return k / 100;
  return Number.NaN;
};
const near = (a, b, what) => assert.ok(Math.abs(a - b) <= FRAME + 1e-6, `${what}: ${a} s, not ${b} s`);

test('the plan of the edit is the joined clip: length, parts and every word, within one frame', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 600_000 }, async (t) => {
  const said = TAKES.map((s) => saidAs(sentences(s, 1.2)));
  const files = [];
  for (const s of said) files.push(await takeFile(s));
  const v = recordedVideo(said, { files, settings: { hardware: { x264Preset: 'ultrafast' } } });
  const [first, second, third] = Object.keys(v.said);
  const run = (command) => commandEditorDraft(v.db, v.id, getEditorDraft(v.db, v.id).rev, command);
  run({ type: 'words.cut', takeId: first, ranges: [{ firstWord: 2, lastWord: 3 }], cut: true }); // inside a sentence
  run({ type: 'words.cut', takeId: first, ranges: [{ firstWord: 6, lastWord: 7 }], cut: true }); // the end of one and the start of the next
  run({ type: 'speed.range', takeId: second, firstWord: 0, lastWord: 5, speed: 1.25 });
  const { lines } = getEditorDraft(v.db, v.id).project.package.takePlan;
  run({ type: 'line.decision', lineId: lines.find((l) => l.text.startsWith('chai')).id, decision: 'drop' });
  const scenes = getEditorDraft(v.db, v.id).project.package.scenes.map((s) => s.id);
  run({ type: 'point.move', sceneId: scenes[2], toIndex: 1 });

  const plan = await editorPlan({ db: v.db, settings: v.settings, contentId: v.id });
  const draft = getEditorDraft(v.db, v.id);
  assert.equal(plan.rev, draft.rev);
  const { version } = applyEditorDraft(v.db, v.settings, v.id, draft.rev);
  const { assetId } = await joinPlannedTakes({ db: v.db, settings: v.settings, contentId: v.id, editorVersionId: version.id });
  const clip = v.db.get('SELECT * FROM assets WHERE id = ?', assetId);
  const { joinedFrom, transcript } = parseJson(clip.meta_json, {});

  // Its length: the plan's, the clip's own frames, the file.
  near(plan.seconds, joinedFrom.segments.reduce((n, s) => n + s.frames, 0) / 30, 'the length');
  near(plan.seconds, Number((await probe(clip.path)).streams.find((s) => s.codec_type === 'video').duration), 'the length of the file');
  // Its parts, in the video's order.
  assert.deepEqual(plan.pieces.map((p) => p.takeId), joinedFrom.segments.map((s) => s.takeId));
  assert.ok(plan.pieces.some((p) => p.rate === 1.25), 'the faster part');
  assert.ok(plan.pieces.findIndex((p) => p.takeId === third) < plan.pieces.findLastIndex((p) => p.takeId === second), 'the moved point comes earlier');
  plan.pieces.forEach((p, i) => { near(p.in, joinedFrom.segments[i].in, `part ${i} starts`); near(p.out, joinedFrom.segments[i].out, `part ${i} ends`); });
  // Every word he says in it.
  const placed = plan.takes.flatMap(({ id, starts, ends }) => starts.flatMap((start, i) => (start === null ? [] : [{ text: v.said[id].words[i].text, start, end: ends[i] }]))).sort((a, b) => a.start - b.start);
  assert.deepEqual(placed.map((w) => w.text), transcript.words.map((w) => w.text));
  placed.forEach((w, i) => { near(w.start, transcript.words[i].start, `"${w.text}" starts`); near(w.end, transcript.words[i].end, `"${w.text}" ends`); });
  assert.ok(placed.length >= 25, `${placed.length} words`);
  assert.deepEqual([2, 3, 6, 7].map((i) => plan.takes.find((x) => x.id === first).starts[i]), [null, null, null, null], 'cut words stand nowhere');
  // Every sentence.
  assert.deepEqual(plan.lines.map((l) => l.id), joinedFrom.lines.map((l) => l.id));
  plan.lines.forEach((l, i) => near(l.start, joinedFrom.lines[i].start, l.id));
  // And the sound of the clip agrees: each word is heard where the plan has it.
  const heard = await takeLevels(clip.path);
  for (const w of placed) assert.ok(Math.abs(onset(heard, w.start - 0.06) - w.start) <= FRAME + 0.021, `"${w.text}" is heard at ${onset(heard, w.start - 0.06)} s, planned at ${w.start} s`);
  t.diagnostic(`${plan.seconds} s in ${plan.pieces.length} parts of ${said.reduce((n, s) => n + s.end, 0).toFixed(1)} s, ${placed.length} words`);
});
