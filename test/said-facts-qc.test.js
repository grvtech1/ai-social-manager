// Which quality checks a video gets (src/qc/run.js with src/qc/recording-facts.js). A video made from a script keeps
// exactly the checks it has today.
import { freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { factsPageCheck } from '../src/qc/recording-facts.js';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { newId, parseJson } from '../src/core/util.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { runQc } from '../src/qc/run.js';
import { recordingChecks } from '../src/qc/recording-facts.js';
import { recordingVideo } from './said-facts-seed.mjs';

async function withRender(db, contentId, versionId) {
  const renderId = newId('rnd');
  const dir = path.join(paths.media, contentId, renderId);
  fs.mkdirSync(dir, { recursive: true });
  const video = path.join(dir, 'final.mp4');
  await ffmpeg([
    '-f', 'lavfi', '-i', 'color=c=black:s=180x320:r=10', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000',
    '-t', '4', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '40', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '32k', '-ar', '48000', '-movflags', '+faststart', video,
  ], { timeoutMs: 120_000 });
  db.run(
    `INSERT INTO renders (id, content_id, version_id, status, dir, video_path, video_sha256, duration_s, tts_provider, timings_json, created_at, finished_at)
     VALUES (?, ?, ?, 'succeeded', ?, ?, 'sha', 4, 'upload', '{"scenes":[]}', datetime('now'), datetime('now'))`,
    renderId, contentId, versionId, dir, video,
  );
}

async function checkIds(db, pkg) {
  const item = createContentItem(db, { title: pkg.topic.title, series: pkg.topic.series, pillar: pkg.topic.pillar, language: 'hinglish' });
  const version = addVersion(db, item.id, pkg, { createdBy: 'import' });
  await withRender(db, item.id, version.id);
  await runQc({ db, settings: settingsFor(db), contentId: item.id, recheck: false });
  const row = db.get('SELECT checks_json FROM qc_reports WHERE content_id = ?', item.id);
  return parseJson(row.checks_json, []).map((c) => c.id);
}

// Every check id a script video's report held on 27 Dec 2026, before "Facts you said", in order.
const TODAY = ['package.valid', 'content.placeholders', 'claims.sourced', 'claims.rumor', 'claims.attribution', 'claims.prediction', 'claims.numbers', 'sources.fresh', 'claims.quoted', 'claims.dates', 'facts.onscreen', 'sources.verified', 'hook.matches', 'content.takeaway', 'content.cta', 'language.hype', 'content.no_fake_experience', 'demo.present', 'content.original_value', 'metadata.limits', 'privacy.text', 'content.links', 'disclosure.ai', 'content.repeat_story', 'video.format', 'video.faststart', 'video.size', 'instagram.safe', 'video.duration', 'audio.clipping', 'audio.loudness', 'audio.intelligible', 'audio.silence', 'captions.fit', 'captions.match', 'slides.fit', 'assets.rights', 'privacy.media', 'privacy.screen_scan', 'demo.recording_fit', 'assets.voice', 'critic.loudness', 'critic.word_ends', 'critic.transitions', 'critic.first_frame_motion', 'series.length', 'disclosure.voice_match', 'human.only', 'writing.human', 'hook.formula', 'hook.length', 'hook.early_value', 'hook.title_words', 'hook.opener_style', 'hook.rehook', 'hook.first_frame', 'title.keyword', 'quality.numbers', 'narration.matches_script', 'post.facts', 'cost.summary'];

test('a video made from a script keeps exactly the checks it has today', async () => {
  const db = freshDb();
  const ids = await checkIds(db, packageFromIdea(getIdea('token-basics'), settingsFor(db)));
  assert.deepEqual(ids, TODAY);
});

const NOT_FOR_A_RECORDING = ['claims.sourced', 'claims.attribution', 'claims.prediction', 'claims.rumor', 'claims.quoted', 'claims.dates', 'claims.numbers', 'sources.fresh', 'sources.verified'];
const report = (db, id) => parseJson(db.get('SELECT checks_json FROM qc_reports WHERE content_id = ? ORDER BY rowid DESC LIMIT 1', id).checks_json, []);

test('a video from his recording loses the checks that only read empty lists and warns about its facts', async () => {
  const db = freshDb();
  const video = recordingVideo(db);
  await withRender(db, video.id, video.versionId);
  await runQc({ db, settings: settingsFor(db), contentId: video.id, recheck: false });
  const checks = report(db, video.id);
  const ids = checks.map((c) => c.id);
  assert.deepEqual(ids.filter((id) => NOT_FOR_A_RECORDING.includes(id)), []);
  const facts = checks.find((c) => c.id === 'facts.page');
  assert.equal(facts.status, 'warn', 'a warning, never a stop');
  assert.match(facts.detail, /not on a page you checked/);
  assert.doesNotMatch(facts.detail, /जुलाई|September/, 'the block names them: a list here would be old after the next press');
  assert.doesNotMatch(factsPageCheck([]).detail, /no date and no number/i, 'years and small counts are not listed, so this would be a false sentence');
});

test('the list is left alone for a script and for a recording that has claims; a cited source keeps the source checks', () => {
  const db = freshDb();
  const { id, pkg } = recordingVideo(db);
  const list = NOT_FOR_A_RECORDING.map((x) => ({ id: x, status: 'pass' }));
  const script = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  assert.equal(recordingChecks(db, id, script, list), list);
  assert.deepEqual(recordingChecks(db, id, { ...pkg, claims: [{ id: 'c1' }] }, list), list);
  const ids = (p) => recordingChecks(db, id, p, list).map((c) => c.id);
  assert.deepEqual(ids(pkg), ['facts.page']);
  assert.deepEqual(ids({ ...pkg, timeSensitive: true }), ['facts.page', 'sources.fresh', 'sources.verified']);
  assert.deepEqual(ids({ ...pkg, sources: [{ id: 's1' }] }), ['facts.page', 'sources.fresh', 'sources.verified']);
});
