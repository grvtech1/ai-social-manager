// merge.mjs <project dir | reel.spec.json> [--write]
// Builds the master reel.spec.json from per-chapter working copies (reel.<chapterId>.spec.json, one per chapter author) - the generalised version of the
// hand-written merge the first reel needed. Dry run by default: prints the checks; --write backs up the current master once (reel.spec.skeleton.json) and writes it.
//   * a beat belongs to the chapter whose [a, b) contains its START (so a chapter may split, rename or retime its own beats; ids are free);
//   * a chapter without a working copy keeps the skeleton's beats for its range;
//   * checks: beats contiguous (first 0, last = duration), scenes exist, no beat still on `_placeholder`, a scene file identical to templates/scene.js is only a WARNING (renders, but is unfinished),
//     shared sections (title, fps, duration, size, timeline, sources, derived, audio, mouth, chapters, tracker, motion, transition, presenter, lint, namedSources, payoffWords) equal to the skeleton;
//   * counter.override.json next to the spec replaces the counter (the lead owns the live counter, not a chapter).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHARED = ['title', 'fps', 'duration', 'size', 'timeline', 'sources', 'derived', 'audio', 'mouth', 'chapters', 'tracker', 'motion', 'transition', 'presenter', 'lint', 'namedSources', 'payoffWords'];
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function mergeChapters(dir, { write = false } = {}) {
  const MASTER = path.join(dir, 'reel.spec.json'), SKELETON = path.join(dir, 'reel.spec.skeleton.json');
  const base = read(fs.existsSync(SKELETON) ? SKELETON : MASTER), problems = [], warnings = [], notes = [];
  const tpl = fs.existsSync(path.join(HERE, 'templates/scene.js')) ? fs.readFileSync(path.join(HERE, 'templates/scene.js'), 'utf8').replace(/id: 'template'/, '') : null;
  const specs = {};
  for (const c of base.chapters || []) { const f = path.join(dir, `reel.${c.id}.spec.json`); if (fs.existsSync(f)) specs[c.id] = read(f); }
  const owner = (t) => (base.chapters || []).find((c) => t >= c.a - 1e-6 && t < c.b - 1e-6)?.id ?? base.chapters?.[base.chapters.length - 1]?.id;
  const beats = [];
  for (const c of base.chapters || []) {
    const src = specs[c.id] ? specs[c.id].beats : base.beats;
    const mine = src.filter((b) => owner(b.a) === c.id);
    if (!specs[c.id]) notes.push(`${c.id}: no working copy, the skeleton's ${mine.length} beat(s) are kept`);
    mine.forEach((b) => { if (b.scene === '_placeholder') problems.push(`${c.id}: beat ${b.id} is still a placeholder`); beats.push(b); });
  }
  const baseById = Object.fromEntries(base.beats.map((b) => [b.id, b]));
  beats.forEach((b) => { const o = baseById[b.id]; if (!o) notes.push(`${b.id}: new beat ${b.a}-${b.b}`); else if (Math.abs(b.a - o.a) > 1e-9 || Math.abs(b.b - o.b) > 1e-9) notes.push(`${b.id}: moved ${o.a}-${o.b} -> ${b.a}-${b.b}`); });
  base.beats.forEach((o) => { if (!beats.some((b) => b.id === o.id)) notes.push(`${o.id}: no longer a beat id (split, renamed or removed)`); });
  const ids = new Set(); beats.forEach((b) => { if (ids.has(b.id)) problems.push(`duplicate beat id ${b.id}`); ids.add(b.id); });
  // contiguity
  beats.sort((x, y) => x.a - y.a);
  if (!beats.length) problems.push('no beats');
  else {
    if (Math.abs(beats[0].a) > 1e-6) problems.push(`first beat starts at ${beats[0].a}, not 0`);
    for (let i = 1; i < beats.length; i++) if (Math.abs(beats[i].a - beats[i - 1].b) > 1e-6) problems.push(`gap/overlap: ${beats[i - 1].id} ends ${beats[i - 1].b}, ${beats[i].id} starts ${beats[i].a}`);
    if (Math.abs(beats[beats.length - 1].b - base.duration) > 1e-6) problems.push(`last beat ends ${beats[beats.length - 1].b}, duration is ${base.duration}`);
  }
  // scenes + assets
  const scenes = { ...base.scenes }, assets = { ...(base.assets || {}) };
  for (const [c, s] of Object.entries(specs)) {
    for (const [id, f] of Object.entries(s.scenes || {})) { if (scenes[id] && scenes[id] !== f) problems.push(`${c}: scene id "${id}" maps to ${f} but another chapter / the skeleton has ${scenes[id]}`); scenes[id] = f; }
    for (const [k, v] of Object.entries(s.assets || {})) { if (assets[k] && assets[k] !== v) problems.push(`${c}: asset "${k}" differs from another chapter`); assets[k] = v; }
  }
  const used = new Set(beats.map((b) => b.scene));
  beats.forEach((b) => { if (b.scene !== '_placeholder' && !scenes[b.scene]) problems.push(`beat ${b.id}: scene "${b.scene}" is not in the scenes map`); });
  for (const [id, f] of Object.entries(scenes)) {
    if (!used.has(id)) { delete scenes[id]; continue; }                                  // a scene no beat uses any more is dropped from the master
    const file = path.join(dir, f);
    if (!fs.existsSync(file)) problems.push(`scene ${id}: file ${f} does not exist`);
    else if (tpl && fs.readFileSync(file, 'utf8').replace(/id: '[^']*'/, '') === tpl) warnings.push(`scene ${id}: ${f} is still the unmodified template (it renders, but the beat has no real hero yet)`);
  }
  for (const key of SHARED) for (const [c, s] of Object.entries(specs)) if (!same(s[key], base[key])) problems.push(`${c}: shared section "${key}" differs from the skeleton (only the lead changes it)`);
  const out = { ...base, scenes, assets, beats };
  const ov = path.join(dir, 'counter.override.json'); if (fs.existsSync(ov)) out.counter = read(ov);
  const light = beats.filter((b) => b.theme === 'paper').reduce((t, b) => t + b.b - b.a, 0) / base.duration;
  const res = { ok: problems.length === 0, problems, warnings, notes, beats: beats.length, lightShare: +light.toFixed(3), wrote: false };
  if (write) {
    if (problems.length) throw new Error('not written: fix the problems first');
    if (!fs.existsSync(SKELETON)) fs.copyFileSync(MASTER, SKELETON);
    // the master is rebuilt from the skeleton + the chapter copies: direct edits to the master would be lost, so every write keeps the old master as a backup
    const bak = MASTER.replace(/\.json$/, `.bak-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.copyFileSync(MASTER, bak);
    fs.writeFileSync(MASTER, JSON.stringify(out, null, 2) + '\n'); res.wrote = true; res.backup = bak;
  }
  return res;
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  try {
    const arg = process.argv[2]; if (!arg) { console.error('usage: node merge.mjs <project dir | reel.spec.json> [--write]'); process.exit(2); }
    const dir = arg.endsWith('.json') ? path.dirname(path.resolve(arg)) : path.resolve(arg);
    const r = mergeChapters(dir, { write: process.argv.includes('--write') });
    console.log(`beats ${r.beats}, light share ${(r.lightShare * 100).toFixed(1)} % (bar 55-75), notes ${r.notes.length}`);
    r.notes.forEach((n) => console.log('  note', n)); r.warnings.forEach((n) => console.log('  warn', n));
    if (r.problems.length) { console.log(`PROBLEMS (${r.problems.length}):`); r.problems.forEach((p) => console.log('  -', p)); process.exit(1); }
    console.log(r.wrote ? `wrote ${path.join(dir, 'reel.spec.json')} (skeleton kept in reel.spec.skeleton.json)` : 'no problems (dry run: add --write)');
  } catch (e) { console.error('FAIL', e.message); process.exit(2); }
}
