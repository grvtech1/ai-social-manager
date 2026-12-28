// The sample of "Show something real over the words": a made-up recording from its first edit to its finished video, with three
// files over its words (a wide screen recording that fills the picture, a tall list as a print beside him, sprouts above with
// him below). Drawn pictures, a cartoon presenter and the voice that comes with Windows. Heavy, and only where its video is
// kept: ASM_SHOTS_DIR.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { getSettings } from '../src/core/settings.js';
import { newId, nowIso, sha256File } from '../src/core/util.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { joinPlannedTakes } from '../src/content/takes-job.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { renderContent } from '../src/media/render.js';
import { freshDb, settingsFor } from './helpers.js';
import { skipUnlessFfmpeg } from './insert-trace-fixture.js';
import { addFile } from './over-words-fixture.js';
import { GARDEN_TALK, gardenFiles, presenterScan, presenterTake, spokenTalk } from './over-words-media.js';

const SHOTS = process.env.ASM_SHOTS_DIR ?? '';
const skip = skipUnlessFfmpeg() || (process.platform !== 'win32' && 'needs the voice of Windows') || (!SHOTS && 'only where its video is kept (ASM_SHOTS_DIR)');
/** What he puts over which words of which sentence: [sentence, first word, last word, file, place, start]. */
const OVER = [[1, 0, 9, 'planner', 'full', 0], [2, 0, 9, 'list', 'print', 0], [3, 5, 9, 'sprouts', 'above', 5]];

test('from a new recording to the finished video: each file stands over exactly its words', { skip, timeout: 1_500_000 }, async (t) => {
  for (const d of [paths.tmp, SHOTS]) fs.mkdirSync(d, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'over-sample-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = freshDb();
  const settings = settingsFor(db);
  const talk = await spokenTalk(dir, [...GARDEN_TALK, ['Try one bed this spring and tell me what you grow.', 0.5]]);
  const seconds = Math.ceil(talk.seconds + 0.5);
  const take = await presenterTake(path.join(dir, 'recording.mp4'), seconds, { voice: talk.wav });
  const { contentId } = createRecording(db, settings, { title: 'My garden on one page', language: 'hinglish' });
  const takeId = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', ?, 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    takeId, take, await sha256File(take), contentId, nowIso(), JSON.stringify({ takeLook: { seconds }, takeFace: presenterScan(seconds), transcript: { source: 'made up', method: 'asr', clock: 'file', words: talk.words } }));
  startRecordingEdit(db, contentId);
  const files = await gardenFiles(path.join(dir, 'files'));
  const kinds = { planner: 'screen_recording', list: 'screenshot', sprouts: 'stock_video' };
  for (const [key, kind] of Object.entries(kinds)) addFile(db, null, `ast_${key}`, kind, { onDisk: false, file: files[key].file, seconds: files[key].seconds, sha: await sha256File(files[key].file) });

  let draft = getEditorDraft(db, contentId);
  const firsts = talk.words.flatMap((w, i) => (i === 0 || /[.]$/.test(talk.words[i - 1].text) ? [i] : []));
  for (const [sentence, from, to, key, place, start] of OVER) {
    draft = commandEditorDraft(db, contentId, draft.rev, { type: 'insert.set', takeId, fromWord: firsts[sentence] + from, toWord: firsts[sentence] + to, look: 'file', file: { assetId: `ast_${key}`, start, place } });
  }
  const applied = applyEditorDraft(db, settings, contentId, draft.rev);
  assert.equal(applied.job.type, 'takes.join');
  await joinPlannedTakes({ db, settings, contentId, editorVersionId: applied.version.id });
  db.run("UPDATE jobs SET status = 'succeeded' WHERE status IN ('queued', 'running', 'paused')");
  const { renderId } = await renderContent({ db, secrets: null, settings: getSettings(db), contentId, force: true });
  const row = db.get('SELECT * FROM renders WHERE id = ?', renderId);
  const { drawn } = JSON.parse(row.timings_json).overWords;
  assert.deepEqual(drawn.map((d) => [d.assetId, d.place]), OVER.map(([, , , key, place]) => [`ast_${key}`, place]));
  t.diagnostic(`the video: ${row.duration_s} s; ${JSON.stringify(drawn)}`);
  fs.copyFileSync(row.video_path, path.join(SHOTS, 'sample.mp4'));
  await ffmpeg(['-i', row.video_path, '-vf', 'fps=1,scale=270:480,tile=8x3', '-frames:v', '1', path.join(SHOTS, 'sample-each-second.png')]);
});
