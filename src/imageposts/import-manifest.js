// A finished carousel design (his own PNG + JPEG per slide) checked from FILES ONLY, before anything is saved.
// No database, no data folder, no network: a test walks this module's imports to prove it. It answers one question:
// "are these exactly the pictures, in order, for the slides the app will show?" and gives them a manifest (the order,
// the hash of every file, a caption each) plus one digest of the whole payload, which the save keeps as its proof.
// Every file is read once, size-capped first, and that same buffer is checked and hashed.
//   errors: slide_count_mismatch, bad_png, jpg_incomplete, source_changed, network_forbidden, post_invalid, bad_asset
//   flags:  untracked_item (a picture shows an item its slide text does not: the art is kept, he is told)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { canonicalJson, sha256 } from '../core/util.js';
import { imageInfoOf } from './image-info.js';
import { slidesForPost } from './slides.js';
import { slideText, validateImagePost } from './spec.js';

export const SLIDE_SIZE = Object.freeze({ width: 1080, height: 1350 });
const MAX_FILE_BYTES = 40 * 1024 * 1024;   // one picture file
const MAX_SIDE = 8192;                     // a photo's width or height
const MAX_PIXELS = 40e6;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS = Object.freeze({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 });
// a scheme ("https:", "file:", "data:" - a single letter is a drive), or two slashes of either kind (a network share or device)
const NETWORK_PATH = /^(?:[a-z][a-z0-9+.-]+:|[\\/]{2})/i;
const ASSET_KINDS = Object.freeze({ image: ['.png', '.jpg', '.jpeg'], news_cutout: ['.png'] });
const RIGHTS = Object.freeze(['owned', 'licensed', 'cc']);
const SPEC_ONLY = ({ assets: _assets, customSlides: _custom, ...rest }) => rest;

const err = (code, slide, detail) => ({ code, slide, detail });
const wrongSize = (w, h) => w !== SLIDE_SIZE.width || h !== SLIDE_SIZE.height;
const sizeName = `${SLIDE_SIZE.width} x ${SLIDE_SIZE.height}`;
const isNetwork = (raw) => typeof raw === 'string' && (NETWORK_PATH.test(raw) || NETWORK_PATH.test(path.resolve(raw)));

/** The bytes of a file (size-capped before reading), or the plain reason it cannot be used. */
function readPicture(file) {
  if (typeof file !== 'string' || !file) return { why: 'no file is named' };
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return { why: 'it is not a file' };
    if (stat.size > MAX_FILE_BYTES) return { why: `it is too big (${Math.round(stat.size / 1048576)} MB; at most ${MAX_FILE_BYTES / 1048576} MB)` };
    return { buf: fs.readFileSync(file) };
  } catch (e) {
    return { why: e.code === 'ENOENT' ? 'there is no such file' : `it cannot be read (${e.code ?? 'error'})` };
  }
}

/** The raw picture-data size a PNG header promises (one filter byte per row), or null for interlaced or unusual formats. */
function expectedRaw(ihdr) {
  const [width, height] = [ihdr.readUInt32BE(0), ihdr.readUInt32BE(4)];
  const [depth, colour, interlace] = [ihdr[8], ihdr[9], ihdr[12]];
  if (!CHANNELS[colour] || ![1, 2, 4, 8, 16].includes(depth) || interlace !== 0) return null;
  return height * (1 + Math.ceil((width * CHANNELS[colour] * depth) / 8));
}

/** Why the size in a header is not allowed: exactly the slide size when `slide`, else a sane photo size. */
function sizeProblem(width, height, slide) {
  if (slide) return wrongSize(width, height) ? `it is ${width} x ${height}, not ${sizeName}` : null;
  return width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS ? `it is ${width} x ${height}, too big (at most ${MAX_SIDE} px a side)` : null;
}

/** Why these bytes are not a whole, readable PNG (every block's checksum, the end marker, the exact data size), or null. */
function pngProblem(buf, slide) {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) return 'it is not a PNG file';
  const data = [];
  let [pos, sawEnd, raw] = [8, false, 0];
  while (!sawEnd && pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const end = pos + 12 + len;
    if (end > buf.length) return 'the file is cut short';
    if (zlib.crc32(buf.subarray(pos + 4, pos + 8 + len)) !== buf.readUInt32BE(pos + 8 + len)) return `its ${type} block is damaged`;
    if (pos === 8) {
      if (type !== 'IHDR' || len !== 13) return 'its header is missing';
      const why = sizeProblem(buf.readUInt32BE(16), buf.readUInt32BE(20), slide);
      if (why) return why;
      raw = expectedRaw(buf.subarray(16, 29));
      if (raw === null) return 'its colour format is not supported (interlaced or unusual)';
    }
    if (type === 'IDAT') data.push(buf.subarray(pos + 8, pos + 8 + len));
    sawEnd = type === 'IEND';
    pos = end;
  }
  if (!sawEnd) return 'the end of the file is missing';
  try {
    if (zlib.inflateSync(Buffer.concat(data), { maxOutputLength: raw + 1 }).length !== raw) return 'its picture data is not the size its header says';
  } catch { return 'its picture data cannot be read or is larger than its header says'; }
  return null;
}

/** Why these bytes are not a whole JPEG (start and end markers, the frame size), or null. */
function jpegProblem(buf, slide) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return 'it is not a JPEG file';
  let end = buf.length;
  while (end > 2 && buf[end - 1] === 0) end -= 1;
  if (buf[end - 2] !== 0xff || buf[end - 1] !== 0xd9) return 'its end is missing (the encoding was cut short)';
  const info = imageInfoOf(buf);
  return info ? sizeProblem(info.width, info.height, slide) : 'its size cannot be read';
}

/** The post as the app checks it, with "@name" asset ids swapped for stand-ins; or the plain reasons it is not valid. */
function checkPost(post) {
  if (!post || typeof post !== 'object') return { ok: false, issues: ['there is no post'] };
  const names = Object.keys(post.assets ?? {});
  const stand = (x, key = null) => {
    if (Array.isArray(x)) return x.map((v) => stand(v));
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, stand(v, k)]));
    if (key === 'assetId' && typeof x === 'string' && x.startsWith('@')) return `ast_import${String(names.indexOf(x.slice(1))).padStart(4, '0')}`;
    return x;
  };
  const unknown = JSON.stringify(post.slides ?? []).match(/"@([^"]+)"/g)?.map((m) => m.slice(2, -1)).filter((n) => !names.includes(n)) ?? [];
  if (unknown.length) return { ok: false, issues: [`unknown asset @${unknown[0]}`] };
  return validateImagePost({ ...stand(SPEC_ONLY(post)), language: post.language ?? 'hinglish' });
}

const sourcesText = (post) => (post.sources ?? []).map((s) => `${s.publisher} ${s.title}`).join(' ');
const norm = (t) => String(t ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

function captionOf(entry, slide, post) {
  if (typeof entry.caption === 'string' && entry.caption.trim()) return entry.caption.trim();
  return slide.type === 'sources' ? sourcesText(post) : slideText(slide).join(' · ');
}

/** Items the picture shows that the slide's own text does not (e.g. a fourth bullet drawn into the art). */
function untrackedItems(entry, slide, post, n) {
  const text = norm(slide.type === 'sources' ? sourcesText(post) : slideText(slide).join(' '));
  return (Array.isArray(entry.visible) ? entry.visible : []).filter((item) => !text.includes(norm(item)))
    .map((item) => ({ code: 'untracked_item', slide: n, item, detail: `Slide ${n} shows "${item}", which is not in this slide's text.` }));
}

function checkSlide(entry, slide, post, n) {
  const art = entry && typeof entry === 'object' ? entry : {};
  const [png, jpg] = [readPicture(art.png), readPicture(art.jpg)];
  const pngWhy = png.why ?? pngProblem(png.buf, true);
  const jpgWhy = jpg.why ?? jpegProblem(jpg.buf, true);
  const errors = [];
  if (pngWhy) errors.push(err('bad_png', n, `Slide ${n}: the PNG is not usable: ${pngWhy}.`));
  if (jpgWhy) errors.push(err('jpg_incomplete', n, `Slide ${n}: the JPEG is not complete: ${jpgWhy}.`));
  if (errors.length) return { errors, flags: [] };
  const item = {
    index: n, type: slide.type, png: path.resolve(art.png), pngSha: sha256(png.buf), jpg: path.resolve(art.jpg), jpgSha: sha256(jpg.buf),
    caption: captionOf(art, slide, post), sourceIds: slide.type === 'sources' ? (post.sources ?? []).map((s) => s.id) : [...(slide.sourceIds ?? [])],
  };
  return { errors, flags: untrackedItems(art, slide, post, n), item };
}

function assetProblem(a, file, buf) {
  if (!ASSET_KINDS[a.kind]) return 'kind must be image or news_cutout';
  const ext = path.extname(file).toLowerCase();
  if (!ASSET_KINDS[a.kind].includes(ext)) return `a ${a.kind} must be ${ASSET_KINDS[a.kind].join(' or ')}`;
  const why = ext === '.png' ? pngProblem(buf, false) : jpegProblem(buf, false);
  if (why) return `the file is not usable: ${why}`;
  return RIGHTS.includes(a.usage_rights) && String(a.attribution ?? '').trim() ? null : 'record usage_rights (owned, licensed, cc) and the credit line';
}

function checkAssets(assets) {
  const errors = [];
  const list = [];
  for (const [name, a] of Object.entries(assets && typeof assets === 'object' ? assets : {})) {
    const file = path.resolve(String(a?.file ?? ''));
    const pic = readPicture(a?.file ? file : null);
    const why = pic.why ? `the file is not usable: ${pic.why}` : assetProblem(a, file, pic.buf);
    if (why) errors.push(err('bad_asset', null, `Picture @${name}: ${why}.`));
    else list.push({ name, file, sha: sha256(pic.buf), kind: a.kind, usage_rights: a.usage_rights, license: String(a.license ?? ''), attribution: String(a.attribution), face: a.face ?? null });
  }
  return { errors, list };
}

/** Why an earlier check no longer proves these files: not a manifest, other pictures, another count, another digest. */
function changedSince(expected, manifest) {
  const was = expected?.slides;
  if (!Array.isArray(was) || typeof expected.payloadDigest !== 'string') return [err('source_changed', null, 'The earlier check is not a manifest, so it cannot show that nothing changed.')];
  const moved = manifest.slides.flatMap((s, i) => (was[i] && (was[i].pngSha !== s.pngSha || was[i].jpgSha !== s.jpgSha) ? [err('source_changed', s.index, `Slide ${s.index}: the picture changed after it was checked.`)] : []));
  if (moved.length) return moved;
  if (was.length !== manifest.slides.length) return [err('source_changed', null, `The earlier check had ${was.length} pictures, now there are ${manifest.slides.length}.`)];
  return expected.payloadDigest === manifest.payloadDigest ? [] : [err('source_changed', null, 'The text or settings changed after the pictures were checked.')];
}

/** What is kept about a manifest in the database and in a check file: hashes and captions, no local path, no copy of the post. */
export function publicManifest(manifest) {
  return {
    version: manifest.version, payloadDigest: manifest.payloadDigest,
    slides: manifest.slides.map(({ index, type, pngSha, jpgSha, caption, sourceIds }) => ({ index, type, pngSha, jpgSha, caption, sourceIds })),
    assets: manifest.assets.map(({ file: _file, ...rest }) => rest),
  };
}

const refuse = (errors, flags = []) => ({ ok: false, errors, flags, manifest: null });

/**
 * post: the post file (kind, template, title, slides, caption, hashtags, sources, assets). art: one { png, jpg, caption?,
 * visible? } per drawn slide, in order. expected: a manifest from an earlier check, to prove nothing changed since.
 * Returns { ok, errors, flags, manifest } (manifest is null when there are errors).
 */
export function buildImportManifest({ post, art, expected = null }) {
  const list = Array.isArray(art) ? art : [];
  const wire = [...new Set(list.flatMap((a, i) => (['png', 'jpg'].some((k) => isNetwork(a?.[k])) ? [i + 1] : [])))];
  const assetWire = Object.values(post?.assets && typeof post.assets === 'object' ? post.assets : {}).some((a) => isNetwork(a?.file));
  if (wire.length || assetWire) {
    return refuse([...wire.map((n) => err('network_forbidden', n, `Slide ${n}: pictures must be files on this computer, not web addresses or network paths.`)),
      ...(assetWire ? [err('network_forbidden', null, 'A picture file must be on this computer, not a web address or network path.')] : [])]);
  }
  const checked = checkPost(post);
  if (!checked.ok) return refuse([err('post_invalid', null, `The post is not valid: ${checked.issues.join('; ')}`)]);
  const drawn = slidesForPost(checked.value);
  if (list.length !== drawn.length) {
    const extra = drawn.some((s) => s.type === 'sources') ? ' (the Sources slide counts)' : '';
    return refuse([err('slide_count_mismatch', null, `${list.length} pictures for ${drawn.length} slides${extra}.`)]);
  }
  const parts = drawn.map((slide, i) => checkSlide(list[i], slide, checked.value, i + 1));
  const assets = checkAssets(post.assets);
  const errors = [...parts.flatMap((p) => p.errors), ...assets.errors];
  const flags = parts.flatMap((p) => p.flags);
  if (errors.length) return refuse(errors, flags);
  const slides = parts.map((p) => p.item);
  const spec = SPEC_ONLY(post);
  const payload = {
    v: 1, post: spec,
    slides: slides.map(({ type, pngSha, jpgSha, caption, sourceIds }) => ({ type, pngSha, jpgSha, caption, sourceIds })),
    assets: assets.list.map(({ file: _file, ...rest }) => rest),
  };
  const manifest = { version: 1, post: spec, assets: assets.list, slides, payloadDigest: sha256(canonicalJson(payload)) };
  const moved = expected ? changedSince(expected, manifest) : [];
  return moved.length ? refuse(moved, flags) : { ok: true, errors: [], flags, manifest };
}
