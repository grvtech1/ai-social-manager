// object-shot.mjs --line "<spoken line>" --out <dir> [--dur 5] [--bg white|paper] [--event 2.1]      write the 3D insert shot for a line (object chosen by meaning)
// object-shot.mjs --record <dir> --file clip.mp4 [--still still.png] [--crop x,y,w,h]                  write <dir>/insert.json, the record a desk engine reads next to the clip
// Exit 0 done, 1 no object is meant by the line (nothing written), 2 usage / bad input. Rendering is the runner's own: render.mjs <dir>/shot.spec.json (clip), still.mjs (picture).
import fs from 'node:fs';
import path from 'node:path';
import { writeObjectShot, insertRecord } from './lib/object-shot.mjs';

const a = process.argv.slice(2), opt = (k, d = null) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
try {
  if (opt('record')) {
    const dir = path.resolve(opt('record')), made = JSON.parse(fs.readFileSync(path.join(dir, 'pick.json'), 'utf8'));
    const crop = opt('crop') ? Object.fromEntries(opt('crop').split(',').map(Number).map((v, i) => [['x', 'y', 'w', 'h'][i], v])) : null;
    const rec = insertRecord({ ...made, file: opt('file'), still: opt('still'), crop });
    fs.writeFileSync(path.join(dir, 'insert.json'), JSON.stringify(rec, null, 1));
    console.log(`written: ${path.join(dir, 'insert.json')}`);
  } else {
    if (!opt('line') || !opt('out')) { console.error('usage: node object-shot.mjs --line "<spoken line>" --out <dir> [--dur 5] [--bg white|paper] [--event t]  |  --record <dir> --file clip.mp4 [--still s.png] [--crop x,y,w,h]'); process.exit(2); }
    if (opt('bg') === 'none') { console.error('FAIL a see-through object is made by: node object-cutout.mjs --line "..." --out <dir>'); process.exit(2); }
    const dir = path.resolve(opt('out')), ev = opt('event');
    const r = writeObjectShot(dir, { line: opt('line'), duration: Number(opt('dur', 5)), bg: opt('bg', 'white'), events: ev ? [Number(ev)] : [] });
    if (!r) { console.log('no object: no keyword of any object is in the line (nothing written)'); process.exit(1); }
    fs.writeFileSync(path.join(dir, 'pick.json'), JSON.stringify({ pick: r.pick, spec: r.spec, line: r.line }, null, 1));
    console.log(`${r.pick.why}\nwritten: ${r.specFile}\nrender: node render.mjs "${r.specFile}"   still: node still.mjs "${r.specFile}" --at 2 --out "${dir}"`);
  }
} catch (e) { console.error('FAIL', e.message); process.exit(2); }
