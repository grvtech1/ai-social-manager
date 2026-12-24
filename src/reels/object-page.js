// P10 E1 (A2): the page an object (src/reels/object-input.js) names, read from this video's own captures, and the crop a comparison shows.
//   provePageObject({ db, contentId, pkg, input, cropper? }) -> { ok: true, object, key, crop? } | { ok: false, message: 'Source needed', reason }
//   key    8 hex letters naming the object (objectKey): the spec file and the crop are named for it, so a changed value never reuses an old shot
//   crop   (comparison only) { key, marks: { a, b }, bytes }: a PNG of the band of the page where the two numbers stand, and where each stands in it (parts, 0..1)
//   reason as object-input.js, plus 'too_far_apart' (the two numbers do not fit one readable crop), 'private_details' (the crop would show an email, a phone number or an IP address, or the capture was never checked for them) and 'no_crop'
// The page must be a page_still asset of THIS video, captured from the url of the source the object names, with its file still there. The numbers are proven against the words of that
// capture only. `cropper({ file, x, y, w, h })` (image pixels) -> PNG bytes; the default cuts the still with ffmpeg.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseJson, sha256 } from '../core/util.js';
import { ffmpeg } from '../media/ffmpeg.js';
import { isBotWall } from '../media/page-capture.js';
import { lineRects } from '../media/page-text.js';
import { proveObject } from './object-input.js';

const BAND = { pad: 40, least: 120, widest: 2.4 }; // css px above and below the numbers; the least height; the widest the band may be against its height (the kit shows it in a 3.6 : 1 box)
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PAGE_NUMBER = 1; // a web capture is one page

const refuse = (reason) => Object.freeze({ ok: false, message: 'Source needed', reason });

const canonical = (v) => (Array.isArray(v) ? v.map(canonical) : v !== null && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v);

/** 8 hex letters for the object as given, whatever the order of its fields. */
export const objectKey = (object) => sha256(JSON.stringify(canonical(object))).slice(0, 8);

/** The capture of the source the input names, with its words, or null. */
function captureOf(db, contentId, pkg, input) {
  const { sourceId, assetId } = input ?? {};
  const source = typeof sourceId === 'string' ? pkg?.sources?.find((s) => s.id === sourceId) : null;
  const row = source && typeof assetId === 'string' ? db.get("SELECT * FROM assets WHERE id = ? AND kind = 'page_still' AND content_id = ?", assetId, contentId) : null;
  const meta = row ? parseJson(row.meta_json, null) : null;
  const same = meta && (meta.url === source.url || meta.finalUrl === source.url);
  if (!same || isBotWall(meta) || !Array.isArray(meta.words) || typeof row.path !== 'string' || !fs.existsSync(row.path)) return null;
  return { sourceId, assetId, page: PAGE_NUMBER, words: meta.words, file: row.path, meta };
}

/** Where the words of `side.text` stand: [x, y, w, h] in css pixels (one box, even when the text wraps). */
function boxOf(words, { text, wordOffset }) {
  const rects = lineRects(words, wordOffset, wordOffset + text.trim().split(/\s+/u).length);
  const x0 = Math.min(...rects.map((r) => r[0])), y0 = Math.min(...rects.map((r) => r[1]));
  return [x0, y0, Math.max(...rects.map((r) => r[0] + r[2])) - x0, Math.max(...rects.map((r) => r[1] + r[3])) - y0];
}

const overlaps = ([x, y, w, h], band) => x < band.w && x + w > 0 && y < band.y1 && y + h > band.y0;

/** The band of the page for a comparison: full width, from above the higher number to below the lower one. */
function bandOf(meta, words, { a, b }) {
  const [boxA, boxB] = [boxOf(words, a), boxOf(words, b)];
  const top = Math.min(boxA[1], boxB[1]) - BAND.pad, bottom = Math.max(boxA[1] + boxA[3], boxB[1] + boxB[3]) + BAND.pad;
  const grow = Math.max(0, BAND.least - (bottom - top)) / 2;
  const w = meta.css?.w, h = meta.css?.h;
  const y0 = Math.max(0, top - grow), y1 = Math.min(h, bottom + grow);
  if (!(w > 0 && y1 > y0)) return null;
  const band = { w, y0, y1 };
  if (y1 - y0 > w / BAND.widest) return { tooFar: true };
  const mark = ([x, y, bw, bh]) => [x / w, (y - y0) / (y1 - y0), bw / w, bh / (y1 - y0)];
  // a capture that was never looked at for private details (no `pii` list) is not trusted
  return { ...band, pii: !Array.isArray(meta.pii) || meta.pii.some((box) => overlaps(box, band)), marks: { a: mark(boxA), b: mark(boxB) } };
}

/** The default cropper: one cut of the still with ffmpeg, through a temporary folder that is removed at once. */
async function cutWithFfmpeg({ file, x, y, w, h }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'obj-crop-'));
  try {
    const out = path.join(dir, 'crop.png');
    await ffmpeg(['-y', '-i', file, '-vf', `crop=${w}:${h}:${x}:${y}`, '-frames:v', '1', out], { cwd: dir });
    return fs.readFileSync(out);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function cropOf({ capture, band, key, cropper }) {
  const scale = capture.meta.scale > 0 ? capture.meta.scale : 2;
  const y = Math.round(band.y0 * scale);
  try {
    const bytes = await cropper({ file: capture.file, x: 0, y, w: Math.round(band.w * scale), h: Math.round(band.y1 * scale) - y });
    return Buffer.isBuffer(bytes) && bytes.subarray(0, PNG_START.length).equals(PNG_START) ? { key, marks: band.marks, bytes } : null;
  } catch {
    return null; // the reason is never shown: it may name paths
  }
}

export async function provePageObject({ db, contentId, pkg, input, cropper = cutWithFfmpeg }) {
  const capture = captureOf(db, contentId, pkg, input);
  const proof = proveObject(input, capture ?? { sourceId: null, assetId: null, page: null, words: null });
  if (!proof.ok) return proof; // with no capture the page it is given has no words, so that is wrong_page
  const { object } = proof;
  const key = objectKey(object);
  if (object.type === 'gauge') return Object.freeze({ ok: true, object, key });
  const band = bandOf(capture.meta, capture.words, object);
  if (!band) return refuse('wrong_page');
  if (band.tooFar) return refuse('too_far_apart');
  if (band.pii) return refuse('private_details');
  const crop = await cropOf({ capture, band, key, cropper });
  return crop ? Object.freeze({ ok: true, object, key, crop }) : refuse('no_crop');
}
