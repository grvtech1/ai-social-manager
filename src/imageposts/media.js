// Pictures an image post shows besides its text: his creator cut-out (on the cover, and a small round photo in every
// slide's header) and real screenshots he adds. Files come only from the app's own assets (data/uploads), looked up by
// id: a spec never carries a path.
import fs from 'node:fs';
import { paths } from '../config.js';
import { conflict, invalid } from '../core/errors.js';
import { insideDir } from '../core/safe-paths.js';
import { parseJson } from '../core/util.js';
import { svgToPngAsync } from '../media/slides.js';

/** Width, height and type of a PNG or JPEG file, or null. */
export function imageInfo(file) {
  try {
    const b = fs.readFileSync(file);
    if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), mime: 'image/png' };
    let i = 2;
    while (b[0] === 0xff && b[1] === 0xd8 && i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i += 1;
        continue;
      }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5), mime: 'image/jpeg' };
      i += 2 + b.readUInt16BE(i + 2);
    }
  } catch {
    // unreadable
  }
  return null;
}

export const dataUri = (file, mime) => `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;

function assetRow(db, id, kinds) {
  const a = db.get('SELECT * FROM assets WHERE id = ?', String(id ?? ''));
  if (!a || !kinds.includes(a.kind) || !insideDir(paths.uploads, a.path) || !fs.existsSync(a.path)) return null;
  return a;
}

/** His chosen creator cut-out: { file, mime, width, height, face: { cx, cy, h }, onCover }, or null. */
export function creatorFor(db, settings) {
  const c = settings.imagePosts?.creator;
  if (!c?.assetId) return null;
  const a = assetRow(db, c.assetId, ['creator_cutout']);
  const info = a ? imageInfo(a.path) : null;
  const meta = a ? parseJson(a.meta_json, {}) : {};
  const face = meta.face;
  if (!info || !face || !(face.h > 0)) return null;
  return { file: a.path, mime: info.mime, width: info.width, height: info.height, face, onCover: c.onCover !== false, aiMade: meta.aiMade === true };
}

/**
 * The pictures a spec shows, by asset id: his screenshots, real photos (kind image: their credit is on the slide) and,
 * on a Breaking News cover, a photo and the cut-out of the person the news is about (kind news_cutout, with its face
 * box). Each: { file, mime, width, height, privacyChecked, photo, face? }.
 */
export function shotsFor(db, spec) {
  const out = {};
  const wanted = [];
  for (const s of spec?.slides ?? []) {
    if (s.type === 'shot') wanted.push({ id: s.assetId, kinds: ['screenshot', 'image'] });
    if (s.type === 'cover' && s.photo) wanted.push({ id: s.photo.assetId, kinds: ['image'] });
    if (s.type === 'cover' && s.person) wanted.push({ id: s.person.assetId, kinds: ['news_cutout'] });
  }
  for (const w of wanted) {
    const a = assetRow(db, w.id, w.kinds);
    if (!a) throw conflict('A picture this post shows is gone', 'Remove that slide (Edit slide text) or add the picture again.');
    const info = imageInfo(a.path);
    if (!info) throw invalid('That picture is not a PNG or JPEG file');
    // a huge picture would be decoded whole inside the app's own process by the slide renderer
    if (info.width > MAX_SIDE || info.height > MAX_SIDE || info.width * info.height > MAX_PIXELS) throw invalid(`That picture is too big to draw (${info.width}x${info.height}): at most ${MAX_SIDE} px a side`);
    const meta = parseJson(a.meta_json, {});
    const face = a.kind === 'news_cutout' && meta.face?.h >= 20 ? meta.face : null;
    out[w.id] = { file: a.path, ...info, privacyChecked: a.privacy_checked === 1, photo: a.kind !== 'screenshot', aiMade: meta.aiMade === true, ...(face ? { face } : {}) };
  }
  return out;
}

const MAX_SIDE = 8000;
const MAX_PIXELS = 40e6;

/** A round photo of his face for the slide headers, drawn once per post (a 160 px PNG as a data URI). */
export async function creatorAvatar(creator, colors) {
  const size = 160;
  const s = (size * 0.6) / creator.face.h;
  const x = Math.round(size / 2 - creator.face.cx * s);
  const y = Math.round(size / 2 - creator.face.cy * s + size * 0.08);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<defs><clipPath id="c"><circle cx="80" cy="80" r="80"/></clipPath><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${colors.primary}"/><stop offset="1" stop-color="${colors.accent}"/></linearGradient></defs>` +
    `<g clip-path="url(#c)"><rect width="${size}" height="${size}" fill="url(#g)"/>` +
    `<image href="${creator.uri ?? dataUri(creator.file, creator.mime)}" x="${x}" y="${y}" width="${Math.round(creator.width * s)}" height="${Math.round(creator.height * s)}"/></g></svg>`;
  return `data:image/png;base64,${(await svgToPngAsync(svg)).toString('base64')}`;
}
