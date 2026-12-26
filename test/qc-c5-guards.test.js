// C5: three pre-import guards ported from the outside import tool into the app's own QC (all warnings or
// limit rows; nothing here is a new way to block publishing except the existing metadata.limits row).
//  1. video.stream_durations: audio and video end within 0.2 s (warn)
//  2. metadata.limits: #tags counted inside the Instagram caption too, not only in the hashtags list
//  3. youtube.chapters: timestamp lines in the YouTube description follow YouTube's chapter rules (warn)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { newId, parseJson } from '../src/core/util.js';
import { paths } from '../src/config.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea, loadIdeas } from '../src/research/ideas.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { runQc } from '../src/qc/run.js';
import { contentChecks, renderChecks } from '../src/qc/checks.js';
import { streamDurations } from '../src/qc/stream-durations.js';
import { checkYouTubeChapters } from '../src/qc/chapters.js';

// ── 1. Stream durations (pure) ─────────────────────────────────────────────────────────────────

const probeOf = (videoDuration, audioDuration, { noAudio = false } = {}) => ({
  streams: [
    { codec_type: 'video', duration: videoDuration },
    ...(noAudio ? [] : [{ codec_type: 'audio', duration: audioDuration }]),
  ],
});

test('streamDurations: audio and video ending together pass', () => {
  const r = streamDurations(probeOf('60.000000', '60.000000'));
  assert.equal(r.status, 'pass');
  assert.equal(r.fix, null);
});

test('streamDurations: a gap of exactly 0.2 s passes, 0.21 s warns (either stream longer)', () => {
  assert.equal(streamDurations(probeOf('10.0', '10.2')).status, 'pass');
  assert.equal(streamDurations(probeOf('10.2', '10.0')).status, 'pass');
  assert.equal(streamDurations(probeOf('60.0', '60.2')).status, 'pass', 'float noise (60.2 - 60.0) must not tip the boundary');
  assert.equal(streamDurations(probeOf('10.0', '10.21')).status, 'warn');
  assert.equal(streamDurations(probeOf('10.21', '10.0')).status, 'warn');
});

test('streamDurations: the warning names both durations and the fix', () => {
  const r = streamDurations(probeOf('30.00', '31.50'));
  assert.equal(r.status, 'warn');
  assert.match(r.detail, /audio/i);
  assert.match(r.detail, /31\.50/);
  assert.match(r.detail, /video/i);
  assert.match(r.detail, /30\.00/);
  assert.equal(r.fix, 'Re-render, or trim the longer stream');
});

test('streamDurations: a missing stream or a duration that is not a number gives no verdict', () => {
  assert.equal(streamDurations(probeOf('10.0', '10.0', { noAudio: true })), null);
  assert.equal(streamDurations(probeOf('N/A', '10.0')), null);
  assert.equal(streamDurations(probeOf('10.0', undefined)), null);
  assert.equal(streamDurations(probeOf('', '10.0')), null);
  assert.equal(streamDurations({}), null);
  assert.equal(streamDurations(null), null);
});

// ── 3. YouTube chapters (pure) ─────────────────────────────────────────────────────────────────

const chaptersOf = (lines) => ['Intro text', '', ...lines, '', 'Follow for more'].join('\n');

test('checkYouTubeChapters: no timestamp lines means nothing to check', () => {
  assert.deepEqual(checkYouTubeChapters('Just a description\nWith two lines', 60), { found: false });
  assert.deepEqual(checkYouTubeChapters('', 60), { found: false });
  assert.deepEqual(checkYouTubeChapters(undefined, 60), { found: false });
  assert.deepEqual(checkYouTubeChapters('Meet at 5:00pm\nSee 0:00.', 60), { found: false }, 'a timestamp must start the line and be followed by a space');
});

test('checkYouTubeChapters: valid chapters pass (M:SS and H:MM:SS)', () => {
  const ok = checkYouTubeChapters(chaptersOf(['0:00 Intro', '0:20 Setup', '0:45 Result']), 60);
  assert.equal(ok.found, true);
  assert.equal(ok.ok, true);
  const long = checkYouTubeChapters(chaptersOf(['0:00 Intro', '10:00 Middle', '1:00:00 End']), 3700);
  assert.equal(long.ok, true);
});

test('checkYouTubeChapters: chapters exactly 10 s apart pass, 9 s apart fail', () => {
  assert.equal(checkYouTubeChapters(chaptersOf(['0:00 A', '0:10 B', '0:20 C']), 60).ok, true);
  const tooClose = checkYouTubeChapters(chaptersOf(['0:00 A', '0:09 B', '0:20 C']), 60);
  assert.equal(tooClose.ok, false);
  assert.match(tooClose.detail, /10\s?s/);
  assert.match(tooClose.detail, /0:00/);
  assert.match(tooClose.detail, /0:09/);
});

test('checkYouTubeChapters: fewer than 3 entries fail', () => {
  const r = checkYouTubeChapters(chaptersOf(['0:00 A', '0:20 B']), 60);
  assert.equal(r.ok, false);
  assert.match(r.detail, /at least 3/);
});

test('checkYouTubeChapters: the first chapter must be 0:00', () => {
  const r = checkYouTubeChapters(chaptersOf(['0:05 A', '0:20 B', '0:40 C']), 60);
  assert.equal(r.ok, false);
  assert.match(r.detail, /0:00/);
  assert.match(r.detail, /0:05/);
});

test('checkYouTubeChapters: timestamps must go up (a repeat or a step back fails)', () => {
  const back = checkYouTubeChapters(chaptersOf(['0:00 A', '0:30 B', '0:20 C']), 60);
  assert.equal(back.ok, false);
  assert.match(back.detail, /order|ascending/i);
  const same = checkYouTubeChapters(chaptersOf(['0:00 A', '0:30 B', '0:30 C']), 60);
  assert.equal(same.ok, false);
  assert.match(same.detail, /order|ascending/i);
});

test('checkYouTubeChapters: a chapter more than 1 s beyond the video fails; exactly at the end, or 1 s over, passes', () => {
  const beyond = checkYouTubeChapters(chaptersOf(['0:00 A', '0:30 B', '1:02 C']), 60);
  assert.equal(beyond.ok, false);
  assert.match(beyond.detail, /1:02/);
  assert.match(beyond.detail, /60/);
  assert.equal(checkYouTubeChapters(chaptersOf(['0:00 A', '0:30 B', '1:00 C']), 60).ok, true);
  assert.equal(checkYouTubeChapters(chaptersOf(['0:00 A', '0:30 B', '1:01 C']), 60).ok, true, 'the last chapter may sit 1 s past the measured length');
});

test('checkYouTubeChapters: with no usable video length the "beyond the video" rule is skipped (no false message)', () => {
  const lines = chaptersOf(['0:00 A', '0:30 B', '5:00 C']);
  for (const length of [NaN, undefined, null, 0, -3]) {
    assert.equal(checkYouTubeChapters(lines, length).ok, true, `length ${length}`);
  }
});

test('checkYouTubeChapters: a stray time like "12:30 PM meeting" is not a chapter attempt', () => {
  assert.deepEqual(checkYouTubeChapters('Join us\n12:30 PM meeting\nBye', 60), { found: false });
  assert.deepEqual(checkYouTubeChapters('Two times\n12:30 PM meeting\n3:45 PM tea', 600), { found: false }, 'two stamps and no 0:00 is still not an attempt');
});

test('checkYouTubeChapters: a 0:00 line, or three stamp lines, is a chapter attempt and is judged', () => {
  const lone = checkYouTubeChapters('0:00 Intro', 60);
  assert.equal(lone.found, true);
  assert.equal(lone.ok, false);
  const three = checkYouTubeChapters(chaptersOf(['0:05 A', '0:20 B', '0:40 C']), 60);
  assert.equal(three.found, true);
  assert.equal(three.ok, false);
});

test('checkYouTubeChapters: the seconds field is 00-59 (0:75 is not a time)', () => {
  const r = checkYouTubeChapters(chaptersOf(['0:00 A', '0:75 B', '0:90 C']), 600);
  assert.equal(r.found, true);
  assert.match(r.detail, /only 1 chapter/);
  assert.equal(checkYouTubeChapters(chaptersOf(['0:00 A', '0:59 B', '1:30:00 C']), 6000).ok, true);
});

// ── Render checks (a real tiny clip; probe_json is written by hand so each case sets its own numbers) ──

async function clip() {
  const dir = path.join(paths.data, `c5guards-${newId('t')}`);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'qc.mp4');
  await ffmpeg([
    '-f', 'lavfi', '-i', 'testsrc2=s=180x320:r=30',
    '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000',
    '-t', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '35', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '64k', '-ar', '48000', '-movflags', '+faststart', file,
  ], { timeoutMs: 120_000 });
  return file;
}

const renderWith = (file, { video = '60.0', audio = '60.0', format = '60.0' } = {}) => ({
  id: 'rnd_c5',
  video_path: file,
  probe_json: JSON.stringify({
    streams: [
      { codec_type: 'video', codec_name: 'h264', width: 1080, height: 1920, pix_fmt: 'yuv420p', r_frame_rate: '30/1', duration: video },
      { codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 2, duration: audio },
    ],
    format: { duration: format },
  }),
  timings_json: '{}',
  assets_json: '[]',
  dir: path.dirname(file),
  duration_s: Number(format),
});
const pkgWith = (description) => ({ platforms: { youtube: { description } } });
const rowOf = (checks, id) => checks.find((c) => c.id === id);

test('renderChecks: video.stream_durations is a Video warning, never a fail', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const file = await clip();
  const same = rowOf(await renderChecks(renderWith(file), { settings }), 'video.stream_durations');
  assert.equal(same.group, 'Video');
  assert.equal(same.status, 'pass');
  const apart = rowOf(await renderChecks(renderWith(file, { video: '60.0', audio: '61.0' }), { settings }), 'video.stream_durations');
  assert.equal(apart.status, 'warn', 'the outside tool refuses at import; here it is a warning, because fail blocks publishing');
  assert.equal(apart.fix, 'Re-render, or trim the longer stream');
  const unknown = await renderChecks(renderWith(file, { video: 'N/A' }), { settings });
  assert.equal(rowOf(unknown, 'video.stream_durations'), undefined, 'no verdict is invented when a duration is not measured');
});

test('renderChecks: youtube.chapters is a Platform warning with the fix, a pass when valid, absent without timestamps', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const file = await clip();
  const render = renderWith(file);

  const noStamps = await renderChecks(render, { settings, pkg: pkgWith('A plain description.') });
  assert.equal(rowOf(noStamps, 'youtube.chapters'), undefined);
  const noPkg = await renderChecks(render, { settings });
  assert.equal(rowOf(noPkg, 'youtube.chapters'), undefined);

  const valid = rowOf(await renderChecks(render, { settings, pkg: pkgWith(chaptersOf(['0:00 Intro', '0:10 Middle', '0:20 End'])) }), 'youtube.chapters');
  assert.equal(valid.group, 'Platform');
  assert.equal(valid.status, 'pass');

  const bad = rowOf(await renderChecks(render, { settings, pkg: pkgWith(chaptersOf(['0:00 Intro', '0:09 Middle', '0:20 End'])) }), 'youtube.chapters');
  assert.equal(bad.group, 'Platform');
  assert.equal(bad.status, 'warn');
  assert.match(bad.detail, /0:09/);
  assert.match(bad.detail, /non-Shorts/, 'says chapters only show on regular videos');
  assert.match(bad.detail, /would not work as chapters/);
  assert.equal(bad.fix, 'Fix the timestamp lines in the YouTube description (YouTube only shows chapters when they start at 0:00, run in order, are at least 10 s apart and there are at least 3)');

  const beyond = rowOf(await renderChecks(render, { settings, pkg: pkgWith(chaptersOf(['0:00 Intro', '0:30 Middle', '1:02 End'])) }), 'youtube.chapters');
  assert.equal(beyond.status, 'warn', 'the 60 s render has no 1:02');
});

// ── 2. Instagram caption hashtags: a separate warning row; metadata.limits stays as it was ───────

const tags = (n) => Array.from({ length: n }, (_, i) => `tag${i + 1}`);

/** The package's checks. The caption ends with the hashtag list line, as src/scripting/platform.js writes it. */
function metadataChecks({ listTags = [], bodyTags = [], bodyText = 'A short caption.', maxHashtags, unvalidatedMax } = {}) {
  const valid = settingsFor(freshDb(), maxHashtags ? { publishing: { instagram: { maxHashtags } } } : {});
  // The settings schema stops at 30 itself; a larger number is put in by hand to prove the cap inside the check.
  const settings = unvalidatedMax ? { ...valid, publishing: { ...valid.publishing, instagram: { ...valid.publishing.instagram, maxHashtags: unvalidatedMax } } } : valid;
  const pkg = structuredClone(packageFromIdea(getIdea('token-basics'), settings));
  const list = listTags.map((t) => `#${t}`);
  pkg.platforms.instagram.hashtags = list;
  pkg.platforms.instagram.caption = [[bodyText, ...bodyTags.map((t) => `#${t}`)].join(' '), ...(list.length ? [list.join(' ')] : [])].join('\n\n');
  const checks = contentChecks(pkg, { settings });
  return { limits: checks.find((c) => c.id === 'metadata.limits'), row: checks.find((c) => c.id === 'instagram.caption_hashtags') };
}

test('instagram.caption_hashtags: every idea-bank package (hashtag list repeated in its caption) has no such row and passes metadata.limits', () => {
  const settings = settingsFor(freshDb());
  for (const idea of loadIdeas()) {
    const checks = contentChecks(packageFromIdea(idea, settings), { settings });
    assert.equal(checks.find((c) => c.id === 'instagram.caption_hashtags'), undefined, idea.id);
    assert.equal(checks.find((c) => c.id === 'metadata.limits').status, 'pass', idea.id);
  }
});

test('instagram.caption_hashtags: the list repeated in the caption is not counted twice', () => {
  const { row, limits } = metadataChecks({ listTags: tags(5) });
  assert.equal(row, undefined);
  assert.equal(limits.status, 'pass');
});

test('instagram.caption_hashtags: 5 list tags plus 2 more distinct tags in the text warns (a warning, never a fail)', () => {
  const { row, limits } = metadataChecks({ listTags: tags(5), bodyTags: ['extra1', 'extra2'] });
  assert.equal(row.status, 'warn');
  assert.equal(row.group, 'Platform');
  assert.match(row.detail, /7/);
  assert.match(row.detail, /5/);
  assert.ok(row.fix);
  assert.equal(limits.status, 'pass', 'metadata.limits is exactly as before: it looks at the list only');
});

test('instagram.caption_hashtags: 5 distinct tags in the caption is within the limit, 6 warns', () => {
  assert.equal(metadataChecks({ bodyTags: tags(5) }).row, undefined);
  const over = metadataChecks({ bodyTags: tags(6) });
  assert.equal(over.row.status, 'warn');
  assert.equal(over.limits.status, 'pass', 'metadata.limits does not change with the caption');
});

test('instagram.caption_hashtags: the same tag again, in any letter case, counts once', () => {
  assert.equal(metadataChecks({ bodyTags: ['ai', 'AI', 'Ai', 'ai', 'ai', 'ai', 'ai'] }).row, undefined);
});

test('instagram.caption_hashtags: #1 and "Tip #1" are numbers, not tags', () => {
  assert.equal(metadataChecks({ bodyText: 'Tip #1: save this. Tip #2: share. #3 #4 #5 #6 #7', bodyTags: tags(5) }).row, undefined);
});

test('instagram.caption_hashtags: tags in other scripts count', () => {
  assert.equal(metadataChecks({ bodyTags: [...tags(5), 'हिंदी'] }).row.status, 'warn');
});

test('instagram.caption_hashtags: it uses the maxHashtags setting (3), capped at 30', () => {
  assert.equal(metadataChecks({ maxHashtags: 3, bodyTags: tags(3) }).row, undefined);
  assert.equal(metadataChecks({ maxHashtags: 3, bodyTags: tags(4) }).row.status, 'warn');
  assert.equal(metadataChecks({ maxHashtags: 30, bodyTags: tags(30) }).row, undefined);
  assert.equal(metadataChecks({ maxHashtags: 30, bodyTags: tags(31) }).row.status, 'warn');
  assert.equal(metadataChecks({ unvalidatedMax: 50, bodyTags: tags(30) }).row, undefined);
  assert.equal(metadataChecks({ unvalidatedMax: 50, bodyTags: tags(31) }).row.status, 'warn', 'never more than 30, whatever the setting');
});

// ── runQc: the package reaches the render checks (src/qc/run.js passes pkg) ───────────────────────

async function fileWithDescription(db, settings, description) {
  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar, language: 'hinglish' });
  const pkg = structuredClone(packageFromIdea(idea, settings));
  pkg.platforms.youtube.description = `${pkg.platforms.youtube.description}\n${description}`;
  const version = addVersion(db, item.id, pkg, { createdBy: 'import' });
  const renderId = newId('rnd');
  const dir = path.join(paths.media, item.id, renderId);
  fs.mkdirSync(dir, { recursive: true });
  const video = path.join(dir, 'final.mp4');
  await ffmpeg([
    '-f', 'lavfi', '-i', 'color=c=black:s=180x320:r=10', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000',
    '-t', '4', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '40', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '32k', '-ar', '48000', '-movflags', '+faststart', video,
  ], { timeoutMs: 120_000 });
  db.run(
    `INSERT INTO renders (id, content_id, version_id, status, dir, video_path, video_sha256, duration_s, tts_provider, timings_json, created_at, finished_at)
     VALUES (?, ?, ?, 'succeeded', ?, ?, 'sha', 4, 'indicf5-clone', '{"scenes":[]}', datetime('now'), datetime('now'))`,
    renderId, item.id, version.id, dir, video,
  );
  return item.id;
}
const reportRows = (db, contentId) => parseJson(db.get('SELECT checks_json FROM qc_reports WHERE content_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1', contentId).checks_json, []);

test('runQc: bad chapters in the YouTube description reach the report as a youtube.chapters warning; none written, no row', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const bad = await fileWithDescription(db, settings, ['0:00 Intro', '0:04 Middle', '0:09 End'].join('\n'));
  await runQc({ db, settings, contentId: bad, recheck: false });
  const row = reportRows(db, bad).find((c) => c.id === 'youtube.chapters');
  assert.ok(row, 'runQc must hand the package to renderChecks');
  assert.equal(row.status, 'warn');
  assert.match(row.detail, /0:04/);

  const none = await fileWithDescription(db, settings, 'No timestamps here.');
  await runQc({ db, settings, contentId: none, recheck: false });
  assert.equal(reportRows(db, none).find((c) => c.id === 'youtube.chapters'), undefined);
});

test('instagram.caption_hashtags: Hindi tags are counted as whole words, not by their first letter', () => {
  const { row } = metadataChecks({ bodyTags: ['हिंदी', 'हिंदू', 'हिंदुस्तान', 'हाथ', 'हार', 'होली'] });
  assert.equal(row?.status, 'warn');
  assert.match(row.detail, /6/);
});
