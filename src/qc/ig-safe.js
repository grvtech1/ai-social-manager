// Is this MP4 one Instagram will take as a Reel? WARN only: it never blocks, and it never approves anything.
//
// Every number below is a line of Meta's published "Reel Specifications"
//   https://developers.facebook.com/docs/instagram-api/reference/ig-user/media   (page updated 28 Sep 2026, read 3 Nov 2026)
// which says, for Reels:
//   Container: MOV or MP4 (MPEG-4 Part 14), no edit lists, moov atom at the front of the file.
//   Audio codec: AAC, 48khz sample rate maximum, 1 or 2 channels (mono or stereo).
//   Video codec: HEVC or H264, progressive scan, closed GOP, 4:2:0 chroma subsampling.
//   Frame rate: 23-60 FPS.
//   Picture size: maximum columns (horizontal pixels): 1920. Required aspect ratio is between 0.01:1 and 10:1.
//   Video bitrate: VBR, 25Mbps maximum.   Audio bitrate: 128kbps.
//   Duration: 15 mins maximum, 3 seconds minimum.   File size: 300MB maximum.
// A rule with no number or no clear limit is shown as a fact and NEVER warns (nothing is invented):
//  - "no edit lists": the page says it, but all 14 Reels this app has published carry the AAC priming edit list
//    ffmpeg always writes, so warning on it would fire on every video. Shown as a fact.
//  - "Audio bitrate: 128kbps": no "maximum" is stated, and Reels with 179-266 kbps audio were accepted. Fact only.
//  - profile, level, audio/video length difference, a missing audio track: the page gives no rule. Facts only.
// Instagram can still refuse a file for a reason it does not publish (the GitHub VP video on 2 Nov 2026 got
// "ERROR" with no reason), so a pass here means "no published rule is broken", not "Instagram will accept it".
import fs from 'node:fs';

const MB = 1_000_000; // Meta writes "300MB" without saying MB or MiB: the smaller one is used, so a file between 300,000,000 and
// 314,572,800 bytes warns here instead of passing silently (the app's hard video.size check counts 300 MiB)
export const IG_REEL_SPEC = Object.freeze({
  source: 'https://developers.facebook.com/docs/instagram-api/reference/ig-user/media (Reel Specifications, page updated 28 Sep 2026)',
  fps: Object.freeze({ min: 23, max: 60 }),
  maxColumns: 1920,
  aspect: Object.freeze({ min: 0.01, max: 10 }),
  videoBitrateMaxBps: 25_000_000,
  audioSampleRateMax: 48_000,
  audioChannels: Object.freeze([1, 2]),
  duration: Object.freeze({ minS: 3, maxS: 15 * 60 }),
  maxBytes: 300 * MB,
});

// ── The file itself: where the moov atom is, edit lists, how x264 was told to build the GOPs ────────────────

const CONTAINERS = new Set(['moov', 'trak', 'edts', 'mdia']);
const MAX_MOOV_BYTES = 32 * 1024 * 1024;
const SEI_SCAN_BYTES = 2 * 1024 * 1024;
const unknownLayout = () => ({ moovBeforeMdat: null, editLists: [], openGop: null, x264: null });

/** Boxes in buf[start, end): [{ type, start (of the box), body (first byte after its header), end }]. */
function boxesIn(buf, start, end) {
  const out = [];
  let at = start;
  while (at + 8 <= end) {
    let size = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    let header = 8;
    if (size === 1 && at + 16 <= end) {
      size = Number(buf.readBigUInt64BE(at + 8));
      header = 16;
    } else if (size === 0) size = end - at;
    if (size < header || at + size > end) break;
    out.push({ type, start: at, body: at + header, end: at + size });
    at += size;
  }
  return out;
}

/** media_time of every entry of an 'elst' box body. */
function mediaTimes(buf, body, end) {
  if (body + 8 > end) return [];
  const version = buf[body];
  const count = buf.readUInt32BE(body + 4);
  const step = version === 1 ? 20 : 12;
  const times = [];
  for (let i = 0; i < count && body + 8 + (i + 1) * step <= end; i += 1) {
    const at = body + 8 + i * step;
    times.push(version === 1 ? Number(buf.readBigInt64BE(at + 8)) : buf.readInt32BE(at + 4));
  }
  return times;
}

function editListsOf(moov) {
  const out = [];
  boxesIn(moov, 8, moov.length).filter((b) => b.type === 'trak').forEach((trak, track) => {
    for (const edts of boxesIn(moov, trak.body, trak.end).filter((b) => b.type === 'edts')) {
      for (const elst of boxesIn(moov, edts.body, edts.end).filter((b) => b.type === 'elst')) {
        out.push({ track, mediaTimes: mediaTimes(moov, elst.body, elst.end) });
      }
    }
  });
  return out;
}

/** The settings string libx264 leaves in the first frame's SEI: { openGop, bframes, keyint } or null. */
function x264Settings(text) {
  const at = text.indexOf('x264 - core');
  if (at < 0) return null;
  const options = text.slice(at, text.indexOf('\0', at) > 0 ? text.indexOf('\0', at) : at + 1500);
  const pick = (key) => options.match(new RegExp(`\\b${key}=(\\S+)`))?.[1] ?? null;
  const open = pick('open_gop');
  // x264 prints open_gop only when it uses B-frames; without any, every GOP is closed.
  return { openGop: open === null ? false : open === '1', bframes: pick('bframes') === null ? null : Number(pick('bframes')), keyint: pick('keyint') === null ? null : Number(pick('keyint')) };
}

/**
 * What the Reel rules ask of the file itself (ffprobe cannot say): { moovBeforeMdat, editLists, openGop, x264 }.
 * Unknown parts are null / []: a file that is not an MP4, is cut short or cannot be read never throws.
 */
export function readMp4Layout(file) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const head = Buffer.alloc(16);
    const top = [];
    for (let at = 0; at + 8 <= size && top.length < 64;) {
      if (fs.readSync(fd, head, 0, 16, at) < 8) break;
      let boxSize = head.readUInt32BE(0);
      const type = head.toString('latin1', 4, 8);
      if (boxSize === 1) boxSize = Number(head.readBigUInt64BE(8));
      else if (boxSize === 0) boxSize = size - at;
      if (boxSize < 8 || !/^[ -~]{4}$/.test(type)) break;
      top.push({ type, at, size: boxSize });
      at += boxSize;
    }
    if (!top.some((b) => b.type === 'ftyp' || b.type === 'moov')) return unknownLayout();
    const moov = top.find((b) => b.type === 'moov');
    const mdat = top.find((b) => b.type === 'mdat');
    const moovBeforeMdat = moov && mdat ? moov.at < mdat.at : null;
    let editLists = [];
    if (moov && moov.size <= MAX_MOOV_BYTES) {
      const buf = Buffer.alloc(Math.min(moov.size, size - moov.at));
      fs.readSync(fd, buf, 0, buf.length, moov.at);
      editLists = editListsOf(buf);
    }
    let x264 = null;
    if (mdat) {
      const buf = Buffer.alloc(Math.min(SEI_SCAN_BYTES, Math.max(0, size - mdat.at - 8)));
      fs.readSync(fd, buf, 0, buf.length, mdat.at + 8);
      x264 = x264Settings(buf.toString('latin1'));
    }
    return { moovBeforeMdat, editLists, openGop: x264 ? x264.openGop : null, x264 };
  } catch {
    return unknownLayout();
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

// ── Facts and findings ─────────────────────────────────────────────────────────────────────────────────────

const finite = (n) => (Number.isFinite(Number(n)) && n !== null && n !== '' ? Number(n) : null);

function rate(text) {
  const [a, b] = String(text ?? '').split('/').map(Number);
  return Number.isFinite(a) && a > 0 ? (Number.isFinite(b) && b > 0 ? a / b : a) : null;
}

const rotationOf = (v) => finite(v.side_data_list?.find((d) => Number.isFinite(Number(d?.rotation)))?.rotation) ?? finite(v.tags?.rotate) ?? 0;

/** The numbers the rules are about, read from ffprobe's JSON (probe), the file size and readMp4Layout. */
export function instagramSafeFacts({ probe, size = null, layout = {} }) {
  const streams = probe?.streams ?? [];
  const v = streams.find((s) => s.codec_type === 'video') ?? {};
  const a = streams.find((s) => s.codec_type === 'audio') ?? null;
  const format = probe?.format ?? {};
  const width = finite(v.width);
  const height = finite(v.height);
  const turned = Math.abs(rotationOf(v)) % 180 === 90; // a phone video stored sideways and turned when shown
  const durationS = finite(format.duration) ?? finite(v.duration);
  const bitrateBps = finite(v.bit_rate)
    ?? (finite(format.bit_rate) !== null ? finite(format.bit_rate) - (finite(a?.bit_rate) ?? 0) : null)
    ?? (size && durationS ? (size * 8) / durationS : null);
  const audioLen = finite(a?.duration);
  const videoLen = finite(v.duration);
  return {
    container: format.format_name ? String(format.format_name) : null,
    video: {
      codec: v.codec_name ?? null, profile: v.profile ?? null, level: finite(v.level), pixFmt: v.pix_fmt ?? null, fieldOrder: v.field_order ?? null,
      width, height, displayWidth: turned ? height : width, displayHeight: turned ? width : height,
      fps: rate(v.avg_frame_rate) ?? rate(v.r_frame_rate), bitrateBps,
    },
    audio: a ? { present: true, codec: a.codec_name ?? null, sampleRate: finite(a.sample_rate), channels: finite(a.channels), bitrateBps: finite(a.bit_rate) } : { present: false },
    durationS,
    sizeBytes: finite(size),
    moovBeforeMdat: layout.moovBeforeMdat ?? null,
    editLists: layout.editLists ?? [],
    openGop: layout.openGop ?? null,
    oddSize: width !== null && height !== null ? width % 2 !== 0 || height % 2 !== 0 : null, // a fact: 4:2:0 video needs even sizes, but Meta's page does not say so
    avDiffS: audioLen !== null && videoLen !== null ? Math.abs(audioLen - videoLen) : null,
  };
}

const CODEC_NAMES = { h264: 'H.264', hevc: 'HEVC' };
const codecName = (c) => CODEC_NAMES[c] ?? String(c ?? '?').toUpperCase();
const mbps = (bps) => `${(bps / 1e6).toFixed(1)} Mbps`;

/** Each broken published rule as [{ rule, detail }] (simple English). Empty when none is broken. */
export function instagramSafeFindings(facts) {
  const { video: v, audio: a } = facts;
  const out = [];
  const add = (rule, detail) => out.push({ rule, detail });
  if (facts.container && !/\b(mp4|mov)\b/.test(facts.container)) add('container', `The file type is "${facts.container}"; Instagram takes MP4 or MOV.`);
  if (facts.moovBeforeMdat === false) add('moov', 'The moov atom (the index of the file) is at the end, not the front; Instagram wants it at the front (fast start).');
  if (v.codec && !['h264', 'hevc'].includes(v.codec)) add('video-codec', `The video codec is ${v.codec}; Instagram takes H.264 or HEVC.`);
  if (v.pixFmt && !v.pixFmt.includes('420')) add('chroma', `The pixel format is ${v.pixFmt}; Instagram wants 4:2:0 chroma subsampling.`);
  if (['tt', 'bb', 'tb', 'bt'].includes(v.fieldOrder)) add('scan', `The picture is interlaced (${v.fieldOrder}); Instagram wants progressive scan.`);
  if (facts.openGop === true) add('gop', 'The video uses open GOPs; Instagram wants closed GOPs.');
  if (v.fps !== null && (v.fps < IG_REEL_SPEC.fps.min - 0.001 || v.fps > IG_REEL_SPEC.fps.max + 0.001)) add('fps', `The frame rate is ${v.fps.toFixed(2)} fps; Instagram takes ${IG_REEL_SPEC.fps.min} to ${IG_REEL_SPEC.fps.max}.`);
  if (v.displayWidth !== null && v.displayWidth > IG_REEL_SPEC.maxColumns) add('width', `The picture is ${v.displayWidth} pixels wide; Instagram takes at most ${IG_REEL_SPEC.maxColumns}.`);
  if (v.displayWidth && v.displayHeight) {
    const ratio = v.displayWidth / v.displayHeight;
    if (ratio < IG_REEL_SPEC.aspect.min || ratio > IG_REEL_SPEC.aspect.max) add('aspect', `The shape is ${v.displayWidth}x${v.displayHeight}; Instagram takes an aspect ratio from ${IG_REEL_SPEC.aspect.min}:1 to ${IG_REEL_SPEC.aspect.max}:1.`);
  }
  if (v.bitrateBps !== null && v.bitrateBps > IG_REEL_SPEC.videoBitrateMaxBps) add('video-bitrate', `The video bitrate is ${mbps(v.bitrateBps)}; Instagram takes at most ${mbps(IG_REEL_SPEC.videoBitrateMaxBps)}.`);
  if (a?.present) {
    if (a.codec && a.codec !== 'aac') add('audio-codec', `The audio codec is ${a.codec}; Instagram takes AAC.`);
    if (a.sampleRate !== null && a.sampleRate > IG_REEL_SPEC.audioSampleRateMax) add('audio-sample-rate', `The audio sample rate is ${a.sampleRate} Hz; Instagram takes at most ${IG_REEL_SPEC.audioSampleRateMax} Hz.`);
    if (a.channels !== null && !IG_REEL_SPEC.audioChannels.includes(a.channels)) add('audio-channels', `The audio has ${a.channels} channels; Instagram takes mono or stereo.`);
  }
  if (facts.durationS !== null && (facts.durationS < IG_REEL_SPEC.duration.minS || facts.durationS > IG_REEL_SPEC.duration.maxS)) add('duration', `The video is ${facts.durationS.toFixed(1)} s; Instagram Reels run from ${IG_REEL_SPEC.duration.minS} s to ${IG_REEL_SPEC.duration.maxS / 60} minutes.`);
  if (facts.sizeBytes !== null && facts.sizeBytes > IG_REEL_SPEC.maxBytes) add('size', `The file is ${(facts.sizeBytes / MB).toFixed(0)} MB; Instagram takes at most 300 MB.`);
  return out;
}

/** One line of what the file is, for the check's detail. */
function factsLine(f) {
  const v = f.video;
  const level = v.codec === 'h264' && v.level ? ` L${(v.level / 10).toFixed(1)}` : '';
  const audio = f.audio.present ? `${(f.audio.codec ?? '?').toUpperCase()} ${f.audio.sampleRate ? `${f.audio.sampleRate / 1000} kHz` : ''} ${f.audio.channels === 1 ? 'mono' : f.audio.channels === 2 ? 'stereo' : `${f.audio.channels} ch`}`.replace(/\s+/g, ' ') : 'no audio track';
  const parts = [
    `${codecName(v.codec)}${v.profile ? ` ${v.profile}` : ''}${level} ${v.pixFmt ?? ''}`.replace(/\s+/g, ' ').trim(),
    `${v.width ?? '?'}x${v.height ?? '?'}${f.oddSize ? ' (odd size: 4:2:0 video needs even sizes; not an Instagram rule)' : ''}${v.fps ? ` ${Number(v.fps.toFixed(2))} fps` : ''}`,
    audio,
    `${f.durationS !== null ? `${f.durationS.toFixed(1)} s` : '? s'}${v.bitrateBps ? `, video ${mbps(v.bitrateBps)}` : ''}${f.sizeBytes ? `, ${(f.sizeBytes / MB).toFixed(1)} MB` : ''}`,
    f.moovBeforeMdat === true ? 'fast start' : f.moovBeforeMdat === false ? 'moov at the end' : 'moov position unknown',
    f.editLists.length ? `${f.editLists.length} edit list${f.editLists.length === 1 ? '' : 's'} (ffmpeg always writes one for AAC; a fact, not a problem)` : f.moovBeforeMdat !== null ? 'no edit list' : null,
    f.avDiffS !== null ? `audio and video length differ by ${f.avDiffS.toFixed(2)} s` : null,
  ].filter(Boolean);
  return parts.join('; ');
}

const FIX = 'Render the video again in the app, or re-encode it: ffmpeg -i in.mp4 -c:v libx264 -pix_fmt yuv420p -c:a aac -ar 48000 -movflags +faststart out.mp4. This is only a warning: you can still publish.';

/**
 * The QC check "Instagram Reel format". null when Instagram is not one of his platforms. Only ever pass or warn.
 * probe: ffprobe JSON of the final MP4 (the render's probe_json); file: the MP4 (for its size and layout).
 */
export function instagramSafeCheck({ settings, probe, file = null, size = null, layout = null }) {
  if (!settings?.publishing?.platforms?.includes('instagram')) return null;
  const check = (status, detail, fix = null) => ({ id: 'instagram.safe', group: 'Platform', label: 'Instagram Reel format', status, detail, fix });
  let bytes = size;
  if (bytes === null && file) {
    try { bytes = fs.statSync(file).size; } catch { bytes = null; }
  }
  const facts = instagramSafeFacts({ probe, size: bytes, layout: layout ?? (file ? readMp4Layout(file) : {}) });
  const findings = instagramSafeFindings(facts);
  // Nothing measured (an empty probe): unknowns are never findings, and nothing may be said to pass.
  if (!findings.length && !probe?.streams?.length) return check('pass', 'Not checked: the file could not be measured (no probe data), so none of the Instagram Reel rules were looked at.');
  const line = factsLine(facts);
  if (!findings.length) return check('pass', `${line}. No rule on Meta's Reel specifications page is broken. Instagram can still refuse a file for reasons it does not publish.`);
  return check('warn', `${findings.map((f) => f.detail).join(' ')} (${line}).`, FIX);
}
