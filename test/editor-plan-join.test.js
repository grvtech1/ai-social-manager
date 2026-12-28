// The plan the Edit screen asks for is the joined clip, with real FFmpeg on a made-up recording of three small takes: long pauses, sounds nobody
// transcribed, cuts inside a sentence and between two, a faster part and a moved point. Its length, its parts and every word stand where the
// clip has them, within one frame, and where the sound of the clip really has them.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock, videoOrder } from '../public/v5/features/edit/clock.model.js';
import { screenState } from '../public/v5/features/edit/edit.data.js';
import { planClock } from '../public/v5/features/edit/plan.model.js';
import { ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { takeLevels } from '../src/edit/levels.js';
import { applyEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { joinPlannedTakes } from '../src/content/takes-job.js';
import { editorPlan } from '../src/content/editor-plan.js';
import { parseJson } from '../src/core/util.js';
import { SHOP, editShop, recordedVideo, takeFile } from './real-clock-helpers.js';

const FRAME = 1 / 30;

/** When a tone starts at or after `t` (s), from 10 ms levels. */
const onset = (levels, t) => {
  for (let k = Math.max(0, Math.round(t * 100)); k < levels.length; k += 1) if (levels[k] > -30) return k / 100;
  return Number.NaN;
};
const near = (a, b, what) => assert.ok(Math.abs(a - b) <= FRAME + 1e-6, `${what}: ${a} s, not ${b} s`);

/** The Edit screen of this draft, as it opens: its words and what its clock goes by. */
function screenOf(v, draft) {
  const takes = Object.entries(v.said).map(([id, { words, end }]) => ({ id, words, seconds: end + 1, clock: 'file' }));
  const s = screenState({ detail: { item: { id: v.id } }, editor: { ...draft, takes }, takes: { takes: takes.map(({ id, seconds }) => ({ id, url: `/files/${id}.mp4`, seconds })), pauses: { face: 1 }, roll: { state: 'failed', takes: [] } } });
  return { s, doc: buildDoc({ pkg: s.pkg, take: s.take, rules: s.rules }) };
}

test('the plan of the edit is the joined clip: length, parts and every word, within one frame', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 600_000 }, async (t) => {
  const files = [];
  for (const s of SHOP) files.push(await takeFile(s));
  const v = recordedVideo(SHOP, { files, settings: { hardware: { x264Preset: 'ultrafast' } } });
  const [first, second, third] = Object.keys(v.said);
  editShop(v.db, v.id, Object.keys(v.said));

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
  // The page shows the clip's times on its own words, whatever take they are of.
  const { s, doc } = screenOf(v, draft);
  const clock = planClock(plan, doc, s.take.roll);
  const shown = doc.words.filter((w) => clock.starts[w.i] !== null).sort((a, b) => clock.starts[a.i] - clock.starts[b.i]);
  assert.deepEqual(shown.map((w) => w.text), transcript.words.map((w) => w.text));
  shown.forEach((w, i) => { near(clock.starts[w.i], transcript.words[i].start, `"${w.text}" on the page`); near(clock.ends[w.i], transcript.words[i].end, `"${w.text}" ends on the page`); });
  near(clock.end, plan.seconds, 'the length on the page');
  // Its estimate, until the plan is there, is near from the start.
  const guess = outputClock(doc, { rules: s.rules, speed: s.speed, order: videoOrder(doc, s.pkg.takePlan), breaks: new Set(s.take.roll.pieces.map((p) => p.first)) });
  t.diagnostic(`estimate ${guess.end.toFixed(2)} s, words at most ${Math.max(...shown.map((w) => Math.abs(guess.starts[w.i] - clock.starts[w.i]))).toFixed(2)} s off`);
  t.diagnostic(`${plan.seconds} s in ${plan.pieces.length} parts of ${SHOP.reduce((n, s) => n + s.end, 0).toFixed(1)} s, ${placed.length} words`);
});
