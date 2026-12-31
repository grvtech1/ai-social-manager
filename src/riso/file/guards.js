// Pre-import guards — moved from tools/app/import-guards.mjs into the app as the single
// source of truth. tools/app/import-guards.mjs will re-export from here once Phase 2 merges.
//
// Every guard returns { ok: boolean | 'warn', detail: string }.
//   ok === true   — check passed
//   ok === 'warn' — cannot verify (missing data); logged but not a refusal
//   ok === false  — check failed; save mode refuses, dry run reports it
import fs from 'node:fs';
import { checkSoundAndVoice } from './import-facts.js';

/**
 * Guard 1: moov atom must appear before mdat in the MP4 container.
 * Reads only the top-level atom headers (8 bytes each); no full decode.
 * @param {string} videoPath
 * @returns {{ ok: boolean, detail: string }}
 */
export function checkFaststart(videoPath) {
  const fd = fs.openSync(videoPath, 'r');
  try {
    const fileSize = fs.fstatSync(fd).size;
    const buf = Buffer.alloc(8);
    let offset = 0;
    while (offset + 8 <= fileSize) {
      if (fs.readSync(fd, buf, 0, 8, offset) < 8) break;
      const size = buf.readUInt32BE(0);
      const type = buf.subarray(4, 8).toString('latin1');
      if (type === 'moov') {
        return { ok: true, detail: 'moov atom is before mdat (faststart ok)' };
      }
      if (type === 'mdat') {
        return {
          ok: false,
          detail: 'moov atom comes after mdat — video will not start quickly online (fix: ffmpeg -movflags +faststart)',
        };
      }
      if (size === 0) break;
      if (size === 1) {
        const ext = Buffer.alloc(8);
        fs.readSync(fd, ext, 0, 8, offset + 8);
        const hi = ext.readUInt32BE(0);
        const lo = ext.readUInt32BE(4);
        offset += hi * 0x100000000 + lo;
      } else {
        offset += size;
      }
    }
    return { ok: true, detail: 'no mdat found before moov (faststart ok)' };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Guard 2: audio stream duration must end within 0.2 s of the video stream.
 * @param {{ streams?: Array }} probed - ffprobe result object
 * @returns {{ ok: boolean | 'warn', detail: string }}
 */
export function checkStreamDurations(probed) {
  const v = (probed.streams ?? []).find((s) => s.codec_type === 'video');
  const a = (probed.streams ?? []).find((s) => s.codec_type === 'audio');
  if (!v || !a) return { ok: 'warn', detail: 'cannot check stream durations (stream missing)' };
  const vDur = Number(v.duration);
  const aDur = Number(a.duration);
  const diff = Math.abs(aDur - vDur);
  if (diff > 0.2) {
    return {
      ok: false,
      detail: `audio ends at ${aDur.toFixed(2)}s but video ends at ${vDur.toFixed(2)}s — difference ${diff.toFixed(2)}s exceeds 0.20s limit`,
    };
  }
  return { ok: true, detail: `audio ${aDur.toFixed(2)}s / video ${vDur.toFixed(2)}s (within 0.20s)` };
}

/**
 * Guard 3: every scene narration must be built from words actually spoken.
 * spec.spoken is the full spoken text written by import-package.js from caption words.
 * @param {{ spoken?: string, package?: { scenes?: Array } }} spec
 * @returns {{ ok: boolean | 'warn', detail: string }}
 */
export function checkSceneNarrations(spec) {
  if (!spec.spoken) {
    return {
      ok: 'warn',
      detail: 'no spoken field in spec — narration words cannot be verified',
    };
  }
  const normalize = (t) =>
    t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  const spokenSet = new Set(normalize(spec.spoken));
  const issues = [];
  for (const scene of spec.package?.scenes ?? []) {
    const narWords = normalize(scene.narration ?? '');
    const unspoken = [...new Set(narWords.filter((w) => !spokenSet.has(w)))];
    if (unspoken.length > 0) {
      issues.push(`Scene "${scene.id}" narration has words never spoken: ${unspoken.slice(0, 5).join(', ')}`);
    }
  }
  if (issues.length > 0) return { ok: false, detail: issues.join('; ') };
  return { ok: true, detail: 'all scene narrations match spoken text' };
}

/**
 * Guard 4: Instagram — at most 5 hashtags in the hashtags list and in the caption.
 * @param {{ package?: { platforms?: { instagram?: object } } }} spec
 * @returns {{ ok: boolean, detail: string }}
 */
export function checkInstagramHashtags(spec) {
  const ig = spec.package?.platforms?.instagram;
  if (!ig) return { ok: true, detail: 'no Instagram platform in spec' };
  const listCount = ig.hashtags?.length ?? 0;
  if (listCount > 5) {
    return { ok: false, detail: `Instagram hashtags list has ${listCount} entries (limit 5)` };
  }
  const captionTags = (ig.caption ?? '').match(/#\w+/g) ?? [];
  const captionCount = captionTags.length;
  if (captionCount > 5) {
    return { ok: false, detail: `Instagram caption has ${captionCount} hashtags (limit 5)` };
  }
  return { ok: true, detail: `${listCount} hashtags in list, ${captionCount} in caption (both ≤ 5)` };
}

/**
 * Guard 5: YouTube chapter timestamps (if present) must start at 0:00, be in ascending
 * order, have at least 3 entries, each >= 10 s apart, and all within the video duration.
 * @param {{ package?: { platforms?: { youtube?: object } } }} spec
 * @param {number} durationSeconds
 * @returns {{ ok: boolean, detail: string }}
 */
export function checkYouTubeChapters(spec, durationSeconds) {
  const desc = spec.package?.platforms?.youtube?.description ?? '';
  const TIMESTAMP_RE = /^(\d+):(\d{2})(?::(\d{2}))?\s/;
  const chapters = [];
  for (const line of desc.split('\n')) {
    const m = TIMESTAMP_RE.exec(line.trim());
    if (!m) continue;
    const [, a, b, c] = m;
    const secs =
      c !== undefined
        ? Number(a) * 3600 + Number(b) * 60 + Number(c)
        : Number(a) * 60 + Number(b);
    chapters.push({ secs, label: line.trim().split(/\s/)[0] });
  }
  if (chapters.length === 0) return { ok: true, detail: 'no chapter timestamps found' };
  if (chapters.length < 3) {
    return { ok: false, detail: `only ${chapters.length} chapter(s) found; at least 3 required` };
  }
  if (chapters[0].secs !== 0) {
    return { ok: false, detail: `chapters must start at 0:00 (first found: ${chapters[0].label})` };
  }
  for (let i = 1; i < chapters.length; i++) {
    const gap = chapters[i].secs - chapters[i - 1].secs;
    if (gap <= 0) {
      return {
        ok: false,
        detail: `chapter timestamps must be in ascending order (${chapters[i].label} is not after ${chapters[i - 1].label})`,
      };
    }
    if (gap < 10) {
      return {
        ok: false,
        detail: `chapters must be at least 10s apart (${chapters[i - 1].label} → ${chapters[i].label} gap is ${gap}s)`,
      };
    }
  }
  for (const ch of chapters) {
    if (ch.secs > durationSeconds) {
      return {
        ok: false,
        detail: `chapter ${ch.label} (${ch.secs}s) is beyond video duration (${durationSeconds.toFixed(2)}s)`,
      };
    }
  }
  return { ok: true, detail: `${chapters.length} valid chapters from 0:00` };
}

/**
 * Run all 5 guards and return an array of results.
 * guardFailures is the subset with ok === false.
 * @param {string} videoPath
 * @param {object} probed - ffprobe result
 * @param {object} spec
 * @param {number} durationSeconds
 * @returns {{ checks: Array<{name:string,result:object}>, failures: string[] }}
 */
export function runAllGuards(videoPath, probed, spec, durationSeconds) {
  const checks = [
    { name: 'video.faststart',    result: checkFaststart(videoPath) },
    { name: 'audio.sync',         result: checkStreamDurations(probed) },
    { name: 'narration.spoken',   result: checkSceneNarrations(spec) },
    { name: 'instagram.hashtags', result: checkInstagramHashtags(spec) },
    { name: 'youtube.chapters',   result: checkYouTubeChapters(spec, durationSeconds) },
    { name: 'sound.voice',        result: checkSoundAndVoice(spec) },
  ];
  const failures = checks
    .filter(({ result }) => result.ok === false)
    .map(({ name, result }) => `${name}: ${result.detail}`);
  return { checks, failures };
}
