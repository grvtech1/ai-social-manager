// The pages the privacy scan reads (screen tutorial mode, docs/SCREEN-TUTORIAL.md): one frame every STEP seconds,
// read by Windows OCR only when the screen changed since the last frame read (an unchanged screen shows the same
// text), and every few seconds anyway. A minute at a time, so a long recording never fills the disk with frames.
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg } from './ffmpeg.js';

export const STEP = 0.5;
const CHUNK_SECONDS = 60;
const DIFF_W = 160;
// The same per-pixel change the activity and auto-zoom samplers use.
const CHANGED = 24;
// A frame this different from the last one read (share of its pixels) is read again.
const CHANGE_SHARE = 0.004;
// ...and one is read at least this often, even on a screen that looks still (a slow fade, a small new line).
const REFRESH_SECONDS = 3;
// Small interface text reads better a little larger: frames whose long side is under this are read at 1.5×.
const UPSCALE_BELOW = 2000;
const UPSCALE = 1.5;
const even = (v) => Math.max(2, Math.round(v / 2) * 2);

/** Share of pixels that changed by CHANGED or more between two grey frames of the same size. */
export function changedShare(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i += 1) if (Math.abs(a[i] - b[i]) >= CHANGED) n += 1;
  return a.length ? n / a.length : 0;
}

/**
 * Which sampled frames to read: the first, any that changed enough since the last frame read, and one every
 * REFRESH_SECONDS. `last` carries the last frame read across chunks. Returns { pick: boolean[], last }.
 */
export function framesToRead(grays, times, last = { gray: null, t: -Infinity }) {
  const pick = [];
  let ref = last;
  for (let k = 0; k < grays.length; k += 1) {
    const read = !ref.gray || changedShare(grays[k], ref.gray) >= CHANGE_SHARE || times[k] - ref.t >= REFRESH_SECONDS;
    pick.push(read);
    if (read) ref = { gray: grays[k], t: times[k] };
  }
  return { pick, last: ref };
}

/** A page read from a frame shown at `scale`, back in the video's own pixels. */
export function unscalePage(page, scale, { w, h }) {
  const back = (v) => Math.round(v / scale);
  return {
    w,
    h,
    lines: (page.lines ?? []).map((l) => ({ text: l.text, words: (l.words ?? []).map((x) => ({ t: x.t, x: back(x.x), y: back(x.y), w: back(x.w), h: back(x.h) })) })),
  };
}

/**
 * The OCR'd pages of `file` (w×h video pixels) every STEP seconds over [0, seconds): [{ t, page | null }], null for
 * a frame not read (unchanged since the last one read). `ocr(files, { signal })` reads a list of image files.
 * Returns { samples, read } (read = frames read). Frames live in a temp folder under `dir` only while one chunk runs.
 */
export async function scanPages(file, { w, h, seconds, dir, ocr, signal, heartbeat = () => {} }) {
  const scale = Math.max(w, h) < UPSCALE_BELOW ? UPSCALE : 1;
  const ow = even(w * scale);
  const oh = even(h * scale);
  const gh = even((DIFF_W * h) / w);
  const samples = [];
  let last = { gray: null, t: -Infinity };
  let read = 0;
  for (let start = 0; start < seconds; start += CHUNK_SECONDS) {
    const len = Math.min(CHUNK_SECONDS, seconds - start);
    const chunk = fs.mkdtempSync(path.join(dir, 'screen-scan-'));
    try {
      await ffmpeg(['-ss', start.toFixed(3), '-t', len.toFixed(3), '-i', file, '-an', '-filter_complex',
        `[0:v]fps=${1 / STEP},split=2[a][b];[a]scale=${ow}:${oh}:flags=lanczos[o];[b]scale=${DIFF_W}:${gh}:flags=area,format=gray[g]`,
        '-map', '[o]', '-q:v', '2', path.join(chunk, 'f_%05d.jpg'), '-map', '[g]', '-f', 'rawvideo', path.join(chunk, 'grey.raw')], { signal, timeoutMs: 10 * 60_000 });
      const grey = fs.readFileSync(path.join(chunk, 'grey.raw'));
      const size = DIFF_W * gh;
      const jpgs = fs.readdirSync(chunk).filter((n) => n.endsWith('.jpg')).sort();
      const count = Math.min(jpgs.length, Math.floor(grey.length / size));
      const grays = Array.from({ length: count }, (_, k) => grey.subarray(k * size, (k + 1) * size));
      const times = grays.map((_, k) => Math.round((start + k * STEP) * 100) / 100);
      const chosen = framesToRead(grays, times, last);
      last = chosen.last;
      const files = jpgs.slice(0, count).filter((_, k) => chosen.pick[k]).map((n) => path.join(chunk, n));
      const pages = files.length ? await ocr(files, { signal }) : [];
      read += pages.length;
      let p = 0;
      for (let k = 0; k < count; k += 1) samples.push({ t: times[k], page: chosen.pick[k] ? unscalePage(pages[p++] ?? { lines: [] }, scale, { w, h }) : null });
      // A copy of the grey frame outlives the chunk's buffer (the next chunk compares against it).
      if (last.gray) last = { gray: Uint8Array.from(last.gray), t: last.t };
    } finally {
      fs.rmSync(chunk, { recursive: true, force: true });
    }
    await heartbeat();
  }
  return { samples, read };
}
