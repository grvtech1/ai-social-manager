// P10 E1 (A2): the page an object (src/reels/object-input.js) names, read from this video's own captures, and the crop a comparison shows.
//   provePageObject({ db, contentId, pkg, input, cropper? }) -> { ok: true, object, key, crop? } | { ok: false, message: 'Source needed', reason }
//   key    8 hex letters naming the object (objectKey): the spec file and the crop are named for it, so a changed value never reuses an old shot
//   crop   (comparison only) { key, marks: { a, b }, bytes }: a PNG of the band of the page where the two numbers stand, and where each stands in it (parts, 0..1)
//   reason as object-input.js, plus 'no_source_name' (no short name without a number for the source), 'label_not_in_source' (a label is not next to its own number on the page),
//          'too_far_apart' (the two numbers do not fit one readable crop), 'private_details' (the crop would show an image, a filled form field, an email, a phone number or an IP address, or the
//          page was cut short or never confirmed as free of private details) and 'no_crop'
// The name of the source on screen is never the typed one: it is the package source's publisher, else the host of the capture (a name with a number in it is not used).
// A label counts only when its words stand once in the block of its number, within LABEL_GAP words of it, with no other number between them and none on the other side of the label:
// a reading that could bind another number is refused (a wrong refusal costs a retry; a wrong number is on screen).
// The page must be a page_still asset of THIS video, captured from the url of the source the object names, with its file still there. The numbers are proven against the words of that
// capture only. `cropper({ file, x, y, w, h })` (image pixels) -> PNG bytes; the default cuts the still with ffmpeg.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseJson, sha256 } from '../core/util.js';
import { ffmpeg } from '../media/ffmpeg.js';
import { isBotWall } from '../media/page-capture.js';
import { lineRects, normToken, tokensOf } from '../media/page-text.js';
import { proveObject } from './object-input.js';

const BAND = { pad: 40, least: 120, widest: 2.4 }; // css px above and below the numbers; the least height; the widest the band may be against its height (the kit shows it in a 3.6 : 1 box)
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const LABEL_GAP = 4;
const SOURCE_MAX = 50; // what the kit's source line can draw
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
  return { sourceId, assetId, page: PAGE_NUMBER, words: meta.words, file: row.path, meta, publisher: source.publisher, checked: Boolean(row.privacy_checked) };
}

/** The short name of the source for the screen: its publisher, else the host of the capture; never one with a number in it. */
function sourceNameOf({ publisher, meta }) {
  let host = '';
  try {
    host = new URL(meta.finalUrl ?? meta.url).hostname.replace(/^www\./, '');
  } catch { /* no host */ }
  return [publisher, host].map((n) => (typeof n === 'string' ? n.trim() : '')).find((n) => n && n.length <= SOURCE_MAX && !/\p{Nd}/u.test(n)) ?? null;
}

const spanOf = ({ text, wordOffset }) => ({ from: wordOffset, to: wordOffset + text.trim().split(/\s+/u).length });
/**
 * True when the words of `label` stand once in the block of the number at `own` (word indexes [from, to)), with no other reading possible: within LABEL_GAP words of it, no
 * number between them, and no other number on the far side of the label. A label with a number on both sides ("18% in Kota, 40% in Delhi") or one that stands twice is not clear: it is refused.
 */
function labelNear(words, label, own) {
  const tokens = tokensOf(label);
  const block = words[own.from]?.[5];
  if (!tokens.length) return false;
  const hits = words.flatMap((w, i) => (i + tokens.length <= words.length && tokens.every((tk, k) => words[i + k][5] === block && normToken(words[i + k][0]) === tk) ? [i] : []));
  if (hits.length !== 1) return false;
  const [s] = hits;
  const e = s + tokens.length;
  if (s < own.to && e > own.from) return false; // the label is the number's own words
  const others = words.flatMap((w, j) => (w[5] === block && /\p{Nd}/u.test(String(w[0])) && (j < own.from || j >= own.to) ? [j] : []));
  const after = own.from >= e;
  const far = after ? others.filter((j) => j < s) : others.filter((j) => j >= e);
  const between = after ? others.filter((j) => j >= e && j < own.from) : others.filter((j) => j < s && j >= own.to);
  return far.length === 0 && between.length === 0 && (after ? own.from - e : s - own.to) <= LABEL_GAP;
}

const sidesOf = (object) => (object.type === 'compare' ? [object.a, object.b] : [object]);

/** Where the words of `side.text` stand: [x, y, w, h] in css pixels (one box, even when the text wraps). */
function boxOf(words, { text, wordOffset }) {
  const rects = lineRects(words, wordOffset, wordOffset + text.trim().split(/\s+/u).length);
  const x0 = Math.min(...rects.map((r) => r[0])), y0 = Math.min(...rects.map((r) => r[1]));
  return [x0, y0, Math.max(...rects.map((r) => r[0] + r[2])) - x0, Math.max(...rects.map((r) => r[1] + r[3])) - y0];
}

/** True when the crop would show something private: an image or a filled field in the band, a page cut short, or a page nobody confirmed. */
const showsPrivate = ({ meta, checked }, band) => !checked || meta.truncated === true || !Array.isArray(meta.pii)
  || [...meta.pii, ...(meta.images ?? []), ...(meta.fields ?? []).filter((f) => f[5])].some((box) => overlaps(box, band));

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
  return { ...band, marks: { a: mark(boxA), b: mark(boxB) } };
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
  const source = capture ? sourceNameOf(capture) : null;
  if (capture && !source) return refuse('no_source_name');
  const proof = proveObject(capture ? { ...input, source } : input, capture ?? { sourceId: null, assetId: null, page: null, words: null });
  if (!proof.ok) return proof; // with no capture the page it is given has no words, so that is wrong_page
  const { object } = proof;
  if (!sidesOf(object).every((side) => labelNear(capture.words, side.label, spanOf(side)))) return refuse('label_not_in_source');
  const key = objectKey(object);
  if (object.type === 'gauge') return Object.freeze({ ok: true, object, key });
  const band = bandOf(capture.meta, capture.words, object);
  if (!band) return refuse('wrong_page');
  if (band.tooFar) return refuse('too_far_apart');
  if (showsPrivate(capture, band)) return refuse('private_details');
  const crop = await cropOf({ capture, band, key, cropper });
  return crop ? Object.freeze({ ok: true, object, key, crop }) : refuse('no_crop');
}
