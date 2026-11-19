// qc/scoreboard.mjs - merge many out/reel-meta.json files into one table (CSV + markdown) and join the platform
// numbers from a metrics CSV. Just the table: no analysis, no claims.
//   node reels/_stage/qc/scoreboard.mjs <reel-meta.json | reel dir | folder of reels>... [--metrics m.csv] [--out dir]
// Metrics CSV: a header row with reel_id, ig_views, ig_skip_rate, ig_avg_watch_s, yt_views (extra columns ignored,
// order free). JOIN: a LEFT join on reel_id (exact text, trimmed, case-sensitive) from the meta rows; a meta row with
// no metrics row keeps empty metric cells; a metrics row with no meta row is listed under "Unmatched metrics rows"
// in the markdown (never dropped silently). Two meta files with the same reel_id: the newer date wins (then the later
// argument), and the markdown says so.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { args } from '../render/lib.mjs';

export const METRIC_COLS = Object.freeze(['ig_views', 'ig_skip_rate', 'ig_avg_watch_s', 'yt_views']);
export const COLS = Object.freeze([
  'reel_id', 'date', 'dur', 'hook_variant', 'first_move', 'first3s_moves', 'hero', 'shots', 'distinct_moves', 'moves',
  'chapters', 'poses', 'caption_screens', 'caption_mean_words', 'accent_share', 'stage_gap', 'gates_pass', 'still', 'motion',
  'dead_frames', 'stage_active', 'lufs', 'true_peak', 'accent', 'keyword', 'words_method', ...METRIC_COLS,
]);

// RFC-4180-ish CSV (quotes, doubled quotes, commas and newlines inside quotes)
export function parseCSV(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some((c) => c.trim() !== ''));
  if (!head) return [];
  const keys = head.map((h) => h.trim().replace(/^﻿/, ''));
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}

const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
// the gate's number only (stage-pace values carry their target text: "4.1%  (target <= 10%)")
const gv = (m, name) => (m.gates && m.gates.rows[name] ? String(m.gates.rows[name].value).trim().split(/\s+/)[0] : '');

// one meta -> one flat row (metrics empty)
export function flatRow(m) {
  return {
    reel_id: m.reel_id, date: m.date || '', dur: m.dur, hook_variant: m.hook_variant || '', first_move: m.first_move || '',
    first3s_moves: (m.first3s_moves || []).join(' > '), hero: (m.hero || []).map((h) => h.move).join(' '), shots: m.shots,
    distinct_moves: m.distinct_moves, moves: Object.entries(m.moves || {}).map(([k, n]) => `${k}:${n}`).join(' '),
    chapters: (m.chapters || []).length, poses: m.poses ? m.poses.distinct : '',
    caption_screens: m.captions ? m.captions.screens : '', caption_mean_words: m.captions ? m.captions.mean_words : '',
    accent_share: m.captions ? m.captions.accent_share : '', stage_gap: m.stage_gap ?? '',
    gates_pass: m.gates ? (m.gates.pass ? 'PASS' : 'FAIL') : '', still: gv(m, 'still'), motion: gv(m, 'motion'),
    dead_frames: gv(m, 'pace: dead frames'), stage_active: gv(m, 'pace: stage active'),
    lufs: m.loudness ? m.loudness.I : '', true_peak: m.loudness ? m.loudness.TP : '',
    accent: m.accent || '', keyword: m.keyword || '', words_method: m.words_method || '',
    ...Object.fromEntries(METRIC_COLS.map((k) => [k, ''])),
  };
}

// metas + metrics rows -> {rows, unmatched, dupes}; pure
export function buildBoard(metas, metrics = []) {
  const byId = new Map(), dupes = [];
  for (const m of metas) {
    if (!m || !m.reel_id) continue;
    const old = byId.get(m.reel_id);
    if (old) { dupes.push(m.reel_id); if ((old.date || '') > (m.date || '')) continue; }
    byId.set(m.reel_id, m);
  }
  const mById = new Map(metrics.filter((r) => r.reel_id).map((r) => [r.reel_id.trim(), r]));
  const rows = [...byId.values()].map((m) => {
    const row = flatRow(m), x = mById.get(m.reel_id);
    if (x) for (const k of METRIC_COLS) row[k] = x[k] ?? '';
    return row;
  }).sort((a, b) => (a.date === b.date ? String(a.reel_id).localeCompare(String(b.reel_id)) : String(a.date).localeCompare(String(b.date))));
  const unmatched = [...mById.keys()].filter((id) => !byId.has(id));
  return { rows, unmatched, dupes: [...new Set(dupes)] };
}

export function toCSV(rows) { return `${[COLS.join(','), ...rows.map((r) => COLS.map((k) => csvCell(r[k])).join(','))].join('\n')}\n`; }

export function toMarkdown({ rows, unmatched, dupes }) {
  const md = (s) => String(s ?? '').replace(/\|/g, '\\|');
  const lines = [`# Reel scoreboard (${rows.length} reel${rows.length === 1 ? '' : 's'})`, '',
    'Facts per render from out/reel-meta.json, LEFT-joined on reel_id with the metrics CSV. No analysis: just the table.', '',
    `| ${COLS.join(' | ')} |`, `|${COLS.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${COLS.map((k) => md(r[k])).join(' | ')} |`)];
  if (unmatched.length) lines.push('', '## Unmatched metrics rows (no reel-meta.json with that reel_id)', '', ...unmatched.map((id) => `- ${id}`));
  if (dupes.length) lines.push('', '## Duplicate reel_id (newest date kept)', '', ...dupes.map((id) => `- ${id}`));
  return `${lines.join('\n')}\n`;
}

// arguments -> meta file paths: a file, a reel dir (its out/reel-meta.json) or a folder of reel dirs
export function findMetas(inputs) {
  const out = [];
  for (const p of inputs) {
    const f = path.resolve(p);
    if (!fs.existsSync(f)) throw new Error(`not found: ${p}`);
    if (fs.statSync(f).isFile()) { out.push(f); continue; }
    const direct = path.join(f, 'out', 'reel-meta.json');
    if (fs.existsSync(direct)) { out.push(direct); continue; }
    for (const d of fs.readdirSync(f)) { const m = path.join(f, d, 'out', 'reel-meta.json'); if (fs.existsSync(m)) out.push(m); }
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = args(process.argv.slice(2));
  if (!a._.length) { console.error('usage: node qc/scoreboard.mjs <reel-meta.json | reel dir | folder>... [--metrics m.csv] [--out dir]'); process.exit(1); }
  try {
    const files = findMetas(a._);
    if (!files.length) throw new Error('no reel-meta.json found (render a reel first)');
    const metas = files.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
    let metrics = [];
    if (a.metrics) {
      metrics = parseCSV(fs.readFileSync(a.metrics, 'utf8'));
      if (metrics.length && !('reel_id' in metrics[0])) throw new Error(`${a.metrics}: no reel_id column`);
    }
    const board = buildBoard(metas, metrics);
    const outDir = path.resolve(a.out || '.');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'scoreboard.csv'), toCSV(board.rows));
    fs.writeFileSync(path.join(outDir, 'scoreboard.md'), toMarkdown(board));
    console.log(`scoreboard: ${board.rows.length} reel(s) from ${files.length} meta file(s), ${metrics.length} metrics row(s), ${board.unmatched.length} unmatched -> ${outDir}`);
  } catch (e) { console.error('FAIL:', e.message); process.exit(1); }
}
