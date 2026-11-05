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
import { newId } from '../src/core/util.js';
import { paths } from '../src/config.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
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

test('checkYouTubeChapters: a chapter beyond the video fails, one exactly at the end passes', () => {
  const beyond = checkYouTubeChapters(chaptersOf(['0:00 A', '0:30 B', '1:01 C']), 60);
  assert.equal(beyond.ok, false);
  assert.match(beyond.detail, /1:01/);
  assert.match(beyond.detail, /60/);
  assert.equal(checkYouTubeChapters(chaptersOf(['0:00 A', '0:30 B', '1:00 C']), 60).ok, true);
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
  assert.equal(bad.fix, 'Fix the timestamp lines in the YouTube description (YouTube only shows chapters when they start at 0:00, run in order, are at least 10 s apart and there are at least 3)');

  const beyond = rowOf(await renderChecks(render, { settings, pkg: pkgWith(chaptersOf(['0:00 Intro', '0:30 Middle', '1:01 End'])) }), 'youtube.chapters');
  assert.equal(beyond.status, 'warn', 'the 60 s render has no 1:01');
});

// ── 2. Instagram caption hashtags ──────────────────────────────────────────────────────────────

function metadataRow(captionTags, { listTags = [] } = {}) {
  const settings = settingsFor(freshDb());
  const max = settings.publishing.instagram.maxHashtags;
  const pkg = structuredClone(packageFromIdea(getIdea('token-basics'), settings));
  pkg.platforms.instagram.hashtags = listTags;
  pkg.platforms.instagram.caption = `A short caption.${captionTags.map((t) => ` #${t}`).join('')}`;
  return { max, row: contentChecks(pkg, { settings }).find((c) => c.id === 'metadata.limits') };
}
const tags = (n) => Array.from({ length: n }, (_, i) => `tag${i + 1}`);

test('metadata.limits: hashtags typed into the Instagram caption count against the same limit', () => {
  const { max } = metadataRow([]);
  assert.equal(max, 5, 'the limit these cases assume is the default');
  assert.equal(metadataRow(tags(5)).row.status, 'pass', 'exactly the limit passes');
  const over = metadataRow(tags(6)).row;
  assert.equal(over.status, 'fail');
  assert.match(over.detail, /More than 5 hashtags/);
  assert.match(over.detail, /caption/i);
});

test('metadata.limits: a caption without hashtags, and hindi hashtags, are counted correctly', () => {
  assert.equal(metadataRow([]).row.status, 'pass');
  assert.equal(metadataRow([...tags(5), 'हिंदी']).row.status, 'fail', 'a non-latin #tag is a hashtag too');
});

test('metadata.limits: the existing hashtags-list check is unchanged', () => {
  assert.equal(metadataRow([], { listTags: tags(5) }).row.status, 'pass');
  const over = metadataRow([], { listTags: tags(6) }).row;
  assert.equal(over.status, 'fail');
  assert.equal(over.detail, 'More than 5 hashtags');
});
