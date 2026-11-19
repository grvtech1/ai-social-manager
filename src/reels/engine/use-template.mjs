// use-template.mjs <spec> <beat-id> <hero3d|savecard|cursordemo|loopend|scene> [--loop-to <scene-id of beat 0>]   (v1.3)
// Writes scenes/<beat-id>.js from templates/<name>.js inside the reel folder (an existing scene is never overwritten) and prints what to set in the spec
// (scenes entry, beat flags). It does not edit the spec. Exit 0 written, 1 kept (the scene already exists), 2 usage / bad name.
import path from 'node:path';
import { loadSpec } from './lib/spec.mjs';
import { applyTemplate } from './lib/templates.mjs';

const HINT = {
  hero3d: 'beat flags: "hero": true, theme "dark", params.hero = the word or number to extrude (sourced), an event at <= 0.4 s',
  savecard: 'beat lasts 2.0-2.5 s, params.title + params.rows (3-5 rows), every row text >= 30 px (the template uses 36 px)',
  cursordemo: 'beat flag "proof": true (start it before 5 s); params.shot = a key of spec.assets, params.click = [x, y] in the 800 x 560 screenshot, the click lands on the first event',
  loopend: 'the LAST beat; same theme as beat 0; params.loop = a copy of beat 0\'s params',
  scene: 'the plain template of new-reel.mjs',
};

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const a = process.argv.slice(2), opt = (k) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : null; };
  const pos = a.filter((x, i) => !x.startsWith('--') && !(i > 0 && a[i - 1] === '--loop-to'));
  if (pos.length < 3) { console.error('usage: node use-template.mjs <spec> <beat-id> <hero3d|savecard|cursordemo|loopend|scene> [--loop-to <scene-id>]'); process.exit(2); }
  try {
    const S = loadSpec(pos[0]);
    const [, beatId, name] = pos;
    const r = applyTemplate(S.dir, { name, beatId, loopTo: opt('loop-to') });
    console.log(r.written ? `written: ${r.file}` : `kept (exists, not overwritten): ${r.file}`);
    console.log(`set in the spec: "scenes": { "${beatId}": "scenes/${beatId}.js" } and on beat ${beatId}: "scene": "${beatId}"; ${HINT[name]}`);
    process.exit(r.written ? 0 : 1);
  } catch (e) { console.error('FAIL', e.message); process.exit(2); }
}
