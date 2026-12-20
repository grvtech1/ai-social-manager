// Helpers for p04-t4-deck.mjs (A7, Phase 04): draws a synthetic carousel deck as real PNG + JPEG files (so a person can look at
// them), takes before/after snapshots of the throw-away database and its media folder, and prints plain tables.
// Synthetic data only. Nothing here opens a live database or the network.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
export const sha256File = (file) => sha256(fs.readFileSync(file));
export const short = (hex) => String(hex ?? '').slice(0, 10);

/** sharp is a transitive package of the app (not in its package.json): resolved from the app root, loudly missing if absent. */
export function loadSharp(appRoot) {
  try {
    return createRequire(path.join(appRoot, 'package.json'))('sharp');
  } catch (e) {
    throw new Error(`The deck needs the "sharp" package from the app's node_modules to draw real pictures (${e.message}).`);
  }
}

const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const PALETTE = ['#203050', '#1f4d3a', '#4a2a55', '#5a3b1d', '#1d4a55', '#552a2a', '#33354d', '#3d4d1d', '#2a3d55', '#4d1d3d'];

/** The words a slide shows, as short lines (drawn big enough to read in a contact sheet). */
export function slideLines(slide) {
  const pick = (...keys) => keys.map((k) => slide[k]).filter((v) => typeof v === 'string' && v);
  switch (slide.type) {
    case 'cover': return pick('badge', 'hook');
    case 'list': return [slide.heading, ...(slide.items ?? [])];
    case 'stat': return pick('value', 'label');
    case 'sources': return ['Sources', 'Example Wire: A synthetic note'];
    case 'cta': return pick('headline', 'sub');
    default: return pick('heading', 'body', 'label', 'prompt');
  }
}

/** One 1080 x 1350 slide as SVG: slide number, type, its text, and (when `extra` is given) the items drawn on it. */
function slideSvg({ n, total, slide, lines, flagged }) {
  const text = lines.map((l, i) => `<text x="70" y="${470 + i * 120}" font-size="${i === 0 ? 84 : 68}" fill="${flagged?.includes(l) ? '#ffd27a' : '#ffffff'}" font-family="Arial, sans-serif">${esc(l.slice(0, 34))}${flagged?.includes(l) ? '  (not in slide text)' : ''}</text>`).join('');
  return `<svg width="1080" height="1350" xmlns="http://www.w3.org/2000/svg">
<rect width="1080" height="1350" fill="${PALETTE[(n - 1) % PALETTE.length]}"/>
<text x="70" y="220" font-size="190" font-weight="700" fill="#ffffff" font-family="Arial, sans-serif">${n}/${total}</text>
<text x="70" y="310" font-size="58" fill="#c9d4e8" font-family="Arial, sans-serif">A7 synthetic slide, type: ${esc(slide.type)}</text>
${text}
<text x="70" y="1280" font-size="44" fill="#9fb0cf" font-family="Arial, sans-serif">synthetic test picture, not real design work</text>
</svg>`;
}

/**
 * Writes art/NN.png + art/NN.jpg for every drawn slide plus post.json (the tools' import-post format, paths relative to it).
 * `drawn` = the slides as the app draws them (Sources included); `override` = { slide, visibleItems } puts extra items on one picture.
 * Returns { specPath, art: [{ n, png, jpg, caption, visible }] }.
 */
export async function writeDeck({ sharp, dir, post, drawn, override }) {
  const artDir = path.join(dir, 'art');
  fs.mkdirSync(artDir, { recursive: true });
  const art = [];
  for (const [i, slide] of drawn.entries()) {
    const n = i + 1;
    const nn = String(n).padStart(2, '0');
    const over = override && override.slide === n ? override.visibleItems : null;
    const base = slideLines(slide);
    const lines = over ? [base[0], ...over] : base;
    const flagged = over ? over.filter((x) => !base.slice(1).join(' ').toLowerCase().includes(x.toLowerCase())) : [];
    const png = await sharp(Buffer.from(slideSvg({ n, total: drawn.length, slide, lines, flagged }))).removeAlpha().png().toBuffer();
    const jpg = await sharp(png).jpeg({ quality: 90 }).toBuffer();
    fs.writeFileSync(path.join(artDir, `${nn}.png`), png);
    fs.writeFileSync(path.join(artDir, `${nn}.jpg`), jpg);
    art.push({ n, png: `art/${nn}.png`, jpg: `art/${nn}.jpg`, caption: `A7 slide ${n}: ${slide.type}`, visible: over ?? [] });
  }
  const specPath = path.join(dir, 'post.json');
  fs.writeFileSync(specPath, `${JSON.stringify({ ...post, customSlides: art.map(({ png, jpg, caption, visible }) => ({ png, jpg, caption, visible })) }, null, 2)}\n`);
  return { specPath, art };
}

/** A contact sheet (5 x 2 thumbnails, in order) of the given JPEG files, so one look shows the whole deck. */
export async function contactSheet(sharp, files, out) {
  const [tw, th, pad] = [270, 338, 12];
  const cols = 5;
  const rows = Math.ceil(files.length / cols);
  const tiles = await Promise.all(files.map(async (f, i) => ({
    input: await sharp(f).resize(tw, th).jpeg({ quality: 80 }).toBuffer(),
    left: pad + (i % cols) * (tw + pad), top: pad + Math.floor(i / cols) * (th + pad),
  })));
  await sharp({ create: { width: pad + cols * (tw + pad), height: pad + rows * (th + pad), channels: 3, background: '#111111' } })
    .composite(tiles).jpeg({ quality: 85 }).toFile(out);
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

/** Everything a scenario may change: rows, slide files (+ hashes), approval state, jobs. `media` = the data folder's media dir. */
export function snapshot(db, media) {
  const root = path.join(media, 'image-posts');
  const files = Object.fromEntries(walk(root).map((f) => [path.relative(root, f).split(path.sep).join('/'), sha256File(f)]));
  const posts = db.all('SELECT id, state, approved_hash, approved_at, generation_json FROM image_posts ORDER BY id').map((p) => {
    const gen = p.generation_json ? JSON.parse(p.generation_json) : null;
    return { id: p.id, state: p.state, approvedHash: p.approved_hash, approvedAt: p.approved_at, import: gen?.import ? gen.import.checks : gen?.method === 'import' ? 'legacy' : null };
  });
  return {
    rows: posts.length, posts, files,
    pngs: Object.keys(files).filter((f) => f.endsWith('.png')).length,
    approvalsTable: db.get('SELECT COUNT(*) AS n FROM approvals').n,
    approvedPosts: posts.filter((p) => p.state === 'approved').length,
    jobs: db.get('SELECT COUNT(*) AS n FROM jobs').n,
    checkJobs: db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'imagepost.import_check'").n,
  };
}

/** What moved between two snapshots (a changed file = same path, other bytes; changedPngs counts only .png). */
export function delta(a, b) {
  const paths = Object.keys(a.files);
  const changed = paths.filter((p) => b.files[p] !== undefined && b.files[p] !== a.files[p]);
  const gone = paths.filter((p) => b.files[p] === undefined);
  const added = Object.keys(b.files).filter((p) => a.files[p] === undefined);
  // an approval state moved when an old post's state / approval hash / approval time differs, or a new post arrived already approved
  const moved = b.posts.some((q) => {
    const p = a.posts.find((x) => x.id === q.id);
    return p ? q.state !== p.state || q.approvedHash !== p.approvedHash || q.approvedAt !== p.approvedAt : q.state === 'approved' || q.approvedHash !== null;
  }) || a.posts.some((p) => !b.posts.some((q) => q.id === p.id));
  return {
    rows: b.rows - a.rows, added: added.length, changed: changed.length, gone: gone.length,
    changedPngs: changed.filter((p) => p.endsWith('.png')).length, addedPngs: added.filter((p) => p.endsWith('.png')).length,
    approvalsTable: b.approvalsTable - a.approvalsTable, approvedPosts: b.approvedPosts - a.approvedPosts,
    approvalsMoved: moved,
    jobs: b.jobs - a.jobs, checkJobs: b.checkJobs - a.checkJobs,
  };
}

const wrap = (text, width) => {
  const out = [];
  for (const raw of String(text).split('\n')) {
    let line = '';
    for (const w of raw.split(' ')) {
      if (line && (line + ' ' + w).length > width) { out.push(line); line = w; } else line = line ? `${line} ${w}` : w;
    }
    out.push(line);
  }
  return out;
};

/** A plain text table; every cell wraps inside its width. */
export function table(headers, rows, widths) {
  const bar = `+${widths.map((w) => '-'.repeat(w + 2)).join('+')}+`;
  const fmt = (cells) => {
    const cols = cells.map((c, i) => wrap(c ?? '', widths[i]));
    const h = Math.max(...cols.map((c) => c.length));
    return Array.from({ length: h }, (_, l) => `| ${cols.map((c, i) => (c[l] ?? '').padEnd(widths[i])).join(' | ')} |`).join('\n');
  };
  return [bar, fmt(headers), bar, ...rows.flatMap((r) => [fmt(r), bar])].join('\n');
}
