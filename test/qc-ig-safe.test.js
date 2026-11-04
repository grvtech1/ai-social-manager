// Review item #5 (3 Nov 2026): nothing checked a video was Instagram-safe before upload (the GitHub VP video was
// refused by Instagram with "ERROR" and no reason). The check is WARN only: it never blocks and never approves.
// Every threshold below is a line of Meta's published "Reel Specifications"
// (https://developers.facebook.com/docs/instagram-api/reference/ig-user/media, page updated 28 Sep 2026).
// A rule the page does not give a number for is shown as a fact and never warns.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { newId } from '../src/core/util.js';
import { paths } from '../src/config.js';
import { ffmpeg, probe } from '../src/media/ffmpeg.js';
import { IG_REEL_SPEC, readMp4Layout, instagramSafeFacts, instagramSafeFindings, instagramSafeCheck } from '../src/qc/ig-safe.js';
import { renderChecks, summarise } from '../src/qc/checks.js';

/** ffprobe JSON for a video that follows every rule; tests change one thing at a time. */
function goodProbe(over = {}) {
  const video = { codec_type: 'video', codec_name: 'h264', profile: 'High', level: 41, width: 1080, height: 1920, pix_fmt: 'yuv420p', field_order: 'progressive', r_frame_rate: '30/1', avg_frame_rate: '30/1', bit_rate: '6500000', duration: '60.0', ...(over.video ?? {}) };
  const audio = over.noAudio ? null : { codec_type: 'audio', codec_name: 'aac', profile: 'LC', sample_rate: '48000', channels: 2, bit_rate: '192000', duration: '60.0', ...(over.audio ?? {}) };
  return { streams: [video, ...(audio ? [audio] : [])], format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '60.0', bit_rate: '6700000', size: '50000000', ...(over.format ?? {}) } };
}
const LAYOUT_OK = { moovBeforeMdat: true, editLists: [], openGop: false };
const findingsOf = (over = {}, { size = 50_000_000, layout = LAYOUT_OK } = {}) => instagramSafeFindings(instagramSafeFacts({ probe: goodProbe(over), size, layout }));
const rules = (list) => list.map((f) => f.rule);

test('the spec constants are the lines of the published Reel Specifications', () => {
  assert.match(IG_REEL_SPEC.source, /developers\.facebook\.com\/docs\/instagram-api\/reference\/ig-user\/media/);
  assert.deepEqual([IG_REEL_SPEC.fps.min, IG_REEL_SPEC.fps.max], [23, 60]);
  assert.equal(IG_REEL_SPEC.maxColumns, 1920);
  assert.equal(IG_REEL_SPEC.videoBitrateMaxBps, 25_000_000);
  assert.deepEqual([IG_REEL_SPEC.duration.minS, IG_REEL_SPEC.duration.maxS], [3, 900]);
  assert.equal(IG_REEL_SPEC.audioSampleRateMax, 48_000);
});

// ── Facts → findings (fake ffprobe output) ─────────────────────────────────────────────────────

test('a video that follows every documented rule has no finding', () => {
  assert.deepEqual(findingsOf(), []);
});

test('container: MP4/MOV only', () => {
  assert.deepEqual(rules(findingsOf({ format: { format_name: 'matroska,webm' } })), ['container']);
});

test('moov atom must be at the front of the file', () => {
  const late = findingsOf({}, { layout: { ...LAYOUT_OK, moovBeforeMdat: false } });
  assert.deepEqual(rules(late), ['moov']);
  assert.match(late[0].detail, /fast start|faststart|front/i);
  assert.deepEqual(findingsOf({}, { layout: { ...LAYOUT_OK, moovBeforeMdat: null } }), [], 'unknown is not a finding');
});

test('video codec: H.264 or HEVC; 4:2:0 only; progressive only', () => {
  assert.deepEqual(rules(findingsOf({ video: { codec_name: 'vp9' } })), ['video-codec']);
  assert.deepEqual(findingsOf({ video: { codec_name: 'hevc' } }), []);
  assert.deepEqual(rules(findingsOf({ video: { pix_fmt: 'yuv444p' } })), ['chroma']);
  assert.deepEqual(findingsOf({ video: { pix_fmt: 'yuv420p10le' } }), []);
  assert.deepEqual(findingsOf({ video: { pix_fmt: 'yuvj420p' } }), []);
  assert.deepEqual(rules(findingsOf({ video: { field_order: 'tt' } })), ['scan']);
  assert.deepEqual(findingsOf({ video: { field_order: 'unknown' } }), [], 'unknown is not a finding');
});

test('closed GOP: only a stream that says it is open warns', () => {
  assert.deepEqual(rules(findingsOf({}, { layout: { ...LAYOUT_OK, openGop: true } })), ['gop']);
  assert.deepEqual(findingsOf({}, { layout: { ...LAYOUT_OK, openGop: null } }), []);
});

test('frame rate: 23 to 60, both ends allowed', () => {
  const at = (r) => rules(findingsOf({ video: { r_frame_rate: r, avg_frame_rate: r } }));
  assert.deepEqual(at('23/1'), []);
  assert.deepEqual(at('60/1'), []);
  assert.deepEqual(at('24000/1001'), []);
  assert.deepEqual(at('22/1'), ['fps']);
  assert.deepEqual(at('61/1'), ['fps']);
});

test('picture size: at most 1920 columns; a rotated phone video is judged as it is shown', () => {
  assert.deepEqual(rules(findingsOf({ video: { width: 2160, height: 3840 } })), ['width']);
  assert.deepEqual(findingsOf({ video: { width: 1920, height: 1080, side_data_list: [{ side_data_type: 'Display Matrix', rotation: -90 }] } }), []);
  assert.deepEqual(rules(findingsOf({ video: { width: 1080, height: 1920, side_data_list: [{ side_data_type: 'Display Matrix', rotation: 90 }] } })), [], '1080 wide after rotation is fine');
  assert.deepEqual(rules(findingsOf({ video: { width: 2000, height: 1000, side_data_list: [{ rotation: 90 }] } })), [], '2000x1000 turned 90 degrees is 1000 columns');
});

test('aspect ratio: a normal Reel is far inside 0.01:1 to 10:1; a 1:100 sliver is outside', () => {
  assert.deepEqual(findingsOf({ video: { width: 1080, height: 1920 } }), []);
  assert.ok(rules(findingsOf({ video: { width: 10, height: 1900 } })).includes('aspect'));
});

test('odd width or height is a fact, not a warning (the Meta page gives no such rule)', () => {
  assert.deepEqual(findingsOf({ video: { width: 1081, height: 1920 } }), []);
  assert.deepEqual(findingsOf({ video: { width: 1080, height: 1919 } }), []);
  assert.equal(instagramSafeFacts({ probe: goodProbe({ video: { width: 1081, height: 1920 } }), size: 1, layout: LAYOUT_OK }).oddSize, true);
  assert.equal(instagramSafeFacts({ probe: goodProbe(), size: 1, layout: LAYOUT_OK }).oddSize, false);
  const c = instagramSafeCheck({ settings: { publishing: { platforms: ['instagram'] } }, probe: goodProbe({ video: { width: 1081, height: 1920 } }), size: 5e7, layout: LAYOUT_OK });
  assert.equal(c.status, 'pass');
  assert.match(c.detail, /odd/i, 'shown among the facts');
});

test('video bitrate: 25 Mbps at most', () => {
  assert.deepEqual(findingsOf({ video: { bit_rate: '25000000' } }), []);
  assert.deepEqual(rules(findingsOf({ video: { bit_rate: '25000001' } })), ['video-bitrate']);
});

test('audio: AAC, 48 kHz at most, mono or stereo', () => {
  assert.deepEqual(rules(findingsOf({ audio: { codec_name: 'mp3' } })), ['audio-codec']);
  assert.deepEqual(rules(findingsOf({ audio: { sample_rate: '96000' } })), ['audio-sample-rate']);
  assert.deepEqual(findingsOf({ audio: { sample_rate: '44100' } }), []);
  assert.deepEqual(rules(findingsOf({ audio: { channels: 6 } })), ['audio-channels']);
  assert.deepEqual(findingsOf({ audio: { channels: 1 } }), []);
});

test('duration 3 s to 15 minutes; file size 300 MB at most', () => {
  assert.deepEqual(rules(findingsOf({ format: { duration: '2.9' } })), ['duration']);
  assert.deepEqual(findingsOf({ format: { duration: '3' } }), []);
  assert.deepEqual(findingsOf({ format: { duration: '900' } }), []);
  assert.deepEqual(rules(findingsOf({ format: { duration: '900.5' } })), ['duration']);
  assert.deepEqual(rules(findingsOf({}, { size: 301_000_000 })), ['size']);
  assert.deepEqual(findingsOf({}, { size: 299_000_000 }), []);
});

test('facts without a documented limit never warn: audio bitrate, profile, level, edit lists, A/V length, no audio', () => {
  const layout = { ...LAYOUT_OK, editLists: [{ track: 0, mediaTimes: [1024] }, { track: 1, mediaTimes: [1024] }] };
  assert.deepEqual(findingsOf({ audio: { bit_rate: '320000', duration: '62.5' }, video: { profile: 'Baseline', level: 62 } }, { layout }), []);
  assert.deepEqual(findingsOf({ noAudio: true }), []);
  const facts = instagramSafeFacts({ probe: goodProbe({ audio: { duration: '62.5' } }), size: 50_000_000, layout });
  assert.equal(facts.editLists.length, 2, 'edit lists are reported as a fact');
  assert.ok(Math.abs(facts.avDiffS - 2.5) < 1e-9, 'audio/video length difference is reported as a fact');
  assert.equal(facts.audio.present, true);
  assert.equal(instagramSafeFacts({ probe: goodProbe({ noAudio: true }), size: 1, layout }).audio.present, false);
});

test('every finding names the rule and says what it saw', () => {
  const all = findingsOf({ video: { codec_name: 'vp9', pix_fmt: 'yuv444p' }, audio: { codec_name: 'mp3' } });
  assert.equal(all.length, 3);
  for (const f of all) assert.ok(f.rule && f.detail && f.detail.length > 10, JSON.stringify(f));
});

// ── The QC check ───────────────────────────────────────────────────────────────────────────────

test('instagramSafeCheck: null when Instagram is not a platform; otherwise pass or warn, never fail or manual', () => {
  const settings = (platforms) => ({ publishing: { platforms } });
  assert.equal(instagramSafeCheck({ settings: settings(['youtube', 'facebook']), probe: goodProbe(), size: 1, layout: LAYOUT_OK }), null);
  const pass = instagramSafeCheck({ settings: settings(['instagram']), probe: goodProbe(), size: 5e7, layout: LAYOUT_OK });
  assert.equal(pass.id, 'instagram.safe');
  assert.equal(pass.status, 'pass');
  assert.match(pass.detail, /H\.264/);
  const warn = instagramSafeCheck({ settings: settings(['instagram']), probe: goodProbe({ video: { codec_name: 'vp9' } }), size: 5e7, layout: LAYOUT_OK });
  assert.equal(warn.status, 'warn');
  assert.ok(warn.fix);
  assert.equal(summarise([warn]), 'warn', 'a warning from this check is a warning, never a failure');
});

// 4 Nov 2026 (review): unknowns are never findings. A render with an empty probe_json used to warn "file type is unknown".
test('an empty probe (nothing measured) is not a finding and is said plainly as not checked', () => {
  const settings = { publishing: { platforms: ['instagram'] } };
  assert.deepEqual(instagramSafeFindings(instagramSafeFacts({ probe: {}, size: null, layout: {} })), []);
  assert.deepEqual(instagramSafeFindings(instagramSafeFacts({ probe: null, size: null, layout: {} })), []);
  const c = instagramSafeCheck({ settings, probe: {}, size: null, layout: {} });
  assert.equal(c.status, 'pass');
  assert.match(c.detail, /not checked|could not be measured/i);
  assert.doesNotMatch(c.detail, /No rule on Meta/);
  assert.doesNotMatch(c.detail, /null|undefined|NaN/);
});

test('an empty probe still warns about something that IS known (a file over 300 MB)', () => {
  const c = instagramSafeCheck({ settings: { publishing: { platforms: ['instagram'] } }, probe: {}, size: 400_000_000, layout: {} });
  assert.equal(c.status, 'warn');
  assert.match(c.detail, /300 MB/);
});

test('the facts line shows edit lists and the audio/video length difference (facts, never a warning)', () => {
  const settings = { publishing: { platforms: ['instagram'] } };
  const layout = { ...LAYOUT_OK, editLists: [{ track: 0, mediaTimes: [1024] }, { track: 1, mediaTimes: [1024] }] };
  const c = instagramSafeCheck({ settings, probe: goodProbe({ audio: { duration: '62.5' } }), size: 5e7, layout });
  assert.equal(c.status, 'pass', 'neither fact warns');
  assert.match(c.detail, /2 edit lists/);
  assert.match(c.detail, /2\.50 s/);
  assert.match(c.detail, /audio and video (length )?differ/i);
  const none = instagramSafeCheck({ settings, probe: goodProbe(), size: 5e7, layout: LAYOUT_OK });
  assert.match(none.detail, /no edit list/i);
});

// ── Real files (tiny synthetic clips, real ffmpeg) ─────────────────────────────────────────────

async function clip(name, { faststart = true, x264 = null, seconds = 4 } = {}) {
  const dir = path.join(paths.data, `igsafe-${newId('t')}`);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  await ffmpeg([
    '-f', 'lavfi', '-i', 'testsrc2=s=180x320:r=30',
    '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000',
    '-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '35', '-pix_fmt', 'yuv420p', ...(x264 ? ['-x264-params', x264] : []),
    '-c:a', 'aac', '-b:a', '64k', '-ar', '48000', ...(faststart ? ['-movflags', '+faststart'] : []), file,
  ], { timeoutMs: 120_000 });
  return file;
}
const settingsIg = { publishing: { platforms: ['instagram'] } };
const checkOf = async (file) => instagramSafeCheck({ settings: settingsIg, probe: await probe(file) , file });

test('real clip: a good fast-start H.264/AAC file does not warn', async () => {
  const file = await clip('good.mp4');
  const layout = readMp4Layout(file);
  assert.equal(layout.moovBeforeMdat, true);
  const c = await checkOf(file);
  assert.equal(c.status, 'pass', c.detail);
});

test('real clip: a late moov atom warns', async () => {
  const file = await clip('late-moov.mp4', { faststart: false });
  assert.equal(readMp4Layout(file).moovBeforeMdat, false);
  const c = await checkOf(file);
  assert.equal(c.status, 'warn');
  assert.match(c.detail, /moov|fast start/i);
});

test('real clip: an open-GOP x264 stream warns, the default closed one does not', async () => {
  const open = await clip('open.mp4', { x264: 'open-gop=1:bframes=3:keyint=30' });
  assert.equal(readMp4Layout(open).openGop, true);
  assert.ok(rules(instagramSafeFindings(instagramSafeFacts({ probe: await probe(open), size: fs.statSync(open).size, layout: readMp4Layout(open) }))).includes('gop'));
  const closed = await clip('closed.mp4');
  assert.equal(readMp4Layout(closed).openGop, false);
});

test('real clip: the AAC edit list is reported as a fact and does not warn (the 14 Reels the app published all had it)', async () => {
  const file = await clip('edit-list.mp4');
  const layout = readMp4Layout(file);
  assert.ok(layout.editLists.length >= 1, 'ffmpeg writes an AAC priming edit list');
  assert.equal((await checkOf(file)).status, 'pass');
});

test('readMp4Layout: a file that is not an MP4, or is cut short, gives unknowns instead of an error', () => {
  const dir = path.join(paths.data, `igsafe-${newId('t')}`);
  fs.mkdirSync(dir, { recursive: true });
  const junk = path.join(dir, 'junk.mp4');
  fs.writeFileSync(junk, Buffer.from('this is not a video at all'));
  assert.deepEqual(readMp4Layout(junk), { moovBeforeMdat: null, editLists: [], openGop: null, x264: null });
  const none = readMp4Layout(path.join(dir, 'missing.mp4'));
  assert.equal(none.moovBeforeMdat, null);
});

test('renderChecks adds instagram.safe when Instagram is a platform and leaves it out otherwise', async () => {
  const db = freshDb();
  const file = await clip('qc.mp4', { faststart: false });
  const p = await probe(file);
  const render = { id: 'rnd_x', video_path: file, probe_json: JSON.stringify(p), timings_json: '{}', assets_json: '[]', dir: path.dirname(file), duration_s: Number(p.format.duration) };
  const withIg = await renderChecks(render, { settings: settingsFor(db, { publishing: { platforms: ['youtube', 'instagram'] } }) });
  const ig = withIg.find((c) => c.id === 'instagram.safe');
  assert.ok(ig, 'the check is part of the render checks');
  assert.equal(ig.status, 'warn');
  const withoutIg = await renderChecks(render, { settings: settingsFor(db, { publishing: { platforms: ['youtube'] } }) });
  assert.equal(withoutIg.find((c) => c.id === 'instagram.safe'), undefined);
});
