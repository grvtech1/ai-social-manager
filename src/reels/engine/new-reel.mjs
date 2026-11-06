// new-reel.mjs <name> --timeline <timeline.json> [--out dir] [--title "..."] [--vo voice.wav] [--mix mix.wav] [--sources sources.md] [--force]
// Starts a reel project in one command: reels/<name>/ with stage/timeline.json, a first-draft reel.spec.json (chapters = segs, beats = caption units with
// headlines, events, themes, poses; lint strict), one scene per beat copied from templates/scene.js (renders at once), research/sources.md stub, an empty
// mouth schedule when there is no voice, and a brief per chapter in briefs/. Then lints the draft. Next: replace the heroes, fill the sources, `make.mjs`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORK } from './lib/paths.mjs';
import { loadSpec } from './lib/spec.mjs';
import { lintSpec } from './lib/lint.mjs';
import { printLint } from './lint-spec.mjs';
import { buildSpec, chapterBrief, spokenNumbers } from './lib/scaffold.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function newReel({ name, timeline, out, title, vo = null, mix = null, sources = null, force = false }) {
  const dir = path.resolve(out || path.join(WORK, 'reels', name));
  if (fs.existsSync(dir) && fs.readdirSync(dir).length && !force) throw new Error(`${dir} exists and is not empty (pass --force to add files into it)`);
  const tl = JSON.parse(fs.readFileSync(timeline, 'utf8'));
  if (!tl.caps?.length || !tl.dur) throw new Error('timeline.json needs {dur, caps:[{words:[{t,w}]}]} (and optionally fps, segs, ev)');
  // --force only ADDS missing files: authored scenes, the spec, the mouth schedule, the voice and the sources are never overwritten (found by the review)
  const kept = [];
  const put = (rel, write) => { const f = path.join(dir, rel); if (fs.existsSync(f)) { kept.push(rel); return; } fs.mkdirSync(path.dirname(f), { recursive: true }); write(f); };
  let audio = null, mouthVo = null;
  if (vo) { put('voice/vo.wav', (f) => fs.copyFileSync(vo, f)); mouthVo = 'voice/vo.wav'; }
  if (mix) { put('audio/mix.wav', (f) => fs.copyFileSync(mix, f)); audio = { ...(vo ? { voice: 'voice/vo.wav' } : {}), mix: 'audio/mix.wav' }; }
  put('stage/timeline.json', (f) => fs.writeFileSync(f, JSON.stringify(tl, null, 1)));
  const spec = buildSpec(tl, { title: title || name, audio, mouthVo });
  const tpl = fs.readFileSync(path.join(HERE, 'templates/scene.js'), 'utf8');
  for (const b of spec.beats) put(`scenes/${b.id}.js`, (f) => fs.writeFileSync(f, tpl.replace("id: 'template'", `id: '${b.id}'`)));
  if (!vo) {                                                      // no voice yet: a closed mouth for the whole reel (render.mjs rebuilds it from the voice once the voice exists)
    const frames = Math.round(tl.dur * spec.fps);
    put('out/mouth.json', (f) => fs.writeFileSync(f, JSON.stringify({ version: 1, fps: spec.fps, frames, policy: 'scaffold: closed', runs: [[0, frames, 0]], gate: { ok: true } })));
  }
  const src = sources ? fs.readFileSync(sources, 'utf8') : `# sources\n\nEvery number on screen must be here (or in spec.derived). Replace the TODO rows with the real source of each claim.\n\n| claim | source |\n|---|---|\n${spokenNumbers(tl).map((n) => `| ${n} | TODO source |`).join('\n')}\n`;
  put('research/sources.md', (f) => fs.writeFileSync(f, src));
  put('reel.spec.json', (f) => fs.writeFileSync(f, JSON.stringify(spec, null, 2) + '\n'));
  const brief = fs.readFileSync(path.join(HERE, 'templates/chapter-brief.md'), 'utf8');
  for (const c of spec.chapters) put(`briefs/${c.id}.md`, (f) => fs.writeFileSync(f, chapterBrief(brief, spec, c)));
  return { dir, spec, kept, lint: lintSpec(loadSpec(path.join(dir, 'reel.spec.json'))) };
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const a = process.argv.slice(2), opt = (k) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : null; };
  try {
    if (!a[0] || a[0].startsWith('--') || !opt('timeline')) { console.error('usage: node new-reel.mjs <name> --timeline <timeline.json> [--out dir] [--title t] [--vo wav] [--mix wav] [--sources md] [--force]'); process.exit(2); }
    const r = newReel({ name: a[0], timeline: opt('timeline'), out: opt('out'), title: opt('title'), vo: opt('vo'), mix: opt('mix'), sources: opt('sources'), force: a.includes('--force') });
    if (r.kept.length) console.log(`kept ${r.kept.length} existing file(s) untouched (never overwritten): ${r.kept.slice(0, 6).join(', ')}${r.kept.length > 6 ? ', ...' : ''}`);
    console.log(`created ${r.dir}: ${r.spec.beats.length} beats in ${r.spec.chapters.length} chapter(s), briefs/ per chapter, scenes/ from the template`);
    printLint(r.lint);
    console.log(`next: fill research/sources.md, replace the heroes in scenes/*.js (see AUTHORING.md), then  node make.mjs ${path.join(r.dir, 'reel.spec.json')} --preview`);
    process.exit(r.lint.errors.length ? 1 : 0);
  } catch (e) { console.error('FAIL', e.message); process.exit(2); }
}
