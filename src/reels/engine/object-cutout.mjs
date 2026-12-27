// object-cutout.mjs --line "<spoken line>" --out <dir> [--dur 4] [--event 1.2] [--gpu auto|swiftshader|d3d11]
// One command: the object the line names, as a see-through cut-out for a desk. Writes into <dir>: f0001.webp.. (15 a second, at most 60, at most
// 820 px), still.png and insert.json (version 2; Stage render/insert-frames.mjs lays it down). Also the shot spec it was drawn from.
// Exit 0 done, 1 no object is meant by the line (no insert.json), 2 usage / bad input / a failed render.
import fs from 'node:fs';
import path from 'node:path';
import { writeObjectShot } from './lib/object-shot.mjs';
import { CUTOUT_FPS, DESK_W, cutoutFrames, sampleFrames, keptBox, isInside, outSize, cutoutRecord } from './lib/object-cutout.mjs';
import { loadSpec } from './lib/spec.mjs';
import { withSession } from './lib/session.mjs';
import { ensureMouth } from './lib/mouthfile.mjs';
import { SHOT_HIDE } from './lib/shot-profile.mjs';

const a = process.argv.slice(2), opt = (k, d = null) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const mb = (bytes) => (bytes / 1e6).toFixed(1);

async function main() {
  if (!opt('line') || !opt('out')) throw new Error('usage: node object-cutout.mjs --line "<spoken line>" --out <dir> [--dur 4] [--event t] [--gpu auto|swiftshader|d3d11]');
  const duration = Number(opt('dur', 4)), frames = cutoutFrames(duration), ev = opt('event'), events = ev === null ? [] : [Number(ev)];
  if (!events.every((t) => Number.isFinite(t) && t >= 0 && t < duration)) throw new Error(`--event ${ev}: seconds from 0 to ${duration}`);
  const dir = path.resolve(opt('out'));
  const r = writeObjectShot(dir, { line: opt('line'), duration, bg: 'none', events });
  if (!r) { console.log('no object: no keyword of any object is in the line (no insert.json written)'); return 1; }
  console.log(r.pick.why);
  for (const f of fs.readdirSync(dir)) if (/^(f\d{4}\.webp|still\.png|insert\.json)$/.test(f)) fs.rmSync(path.join(dir, f));      // an earlier run of this folder
  const S = loadSpec(r.specFile), started = Date.now();
  let size;
  await withSession(S, { gpu: opt('gpu', 'auto'), hide: SHOT_HIDE, mouthFile: ensureMouth(S), owner: 'reel engine runner (object-cutout.mjs)' }, async (s) => {
    const at = async (i) => { await s.seek(i / CUTOUT_FPS); return s.ink(); };
    const boxes = [];
    for (const i of sampleFrames(frames, events)) boxes.push(await at(i));
    const [W, H] = S.raw.size, crop = keptBox(boxes, W, H);
    size = outSize(crop, DESK_W[r.pick.id]);
    for (let i = 0; i < frames; i++) {
      const box = await at(i);
      if (box && !isInside(box, crop)) throw new Error(`picture ${i + 1} draws outside the kept rectangle (${JSON.stringify(box)} against ${JSON.stringify(crop)}): the object would be cut off`);
      fs.writeFileSync(path.join(dir, `f${String(i + 1).padStart(4, '0')}.webp`), await s.canvas(crop, { size, type: 'webp' }));
    }
    await s.seek(events[0] ?? duration / 2);
    fs.writeFileSync(path.join(dir, 'still.png'), await s.canvas(crop, { size }));
  });
  const seconds = (Date.now() - started) / 1000;
  fs.writeFileSync(path.join(dir, 'insert.json'), JSON.stringify(cutoutRecord({ ...r, frames, size, duration }), null, 1));
  const bytes = fs.readdirSync(dir).reduce((n, f) => { const st = fs.statSync(path.join(dir, f)); return n + (st.isFile() ? st.size : 0); }, 0);
  console.log(`written: ${path.join(dir, 'insert.json')}\n${frames} pictures of ${size.w}x${size.h}: ${(seconds / frames).toFixed(2)} s a picture, folder ${mb(bytes)} MB, on the desk ${mb(frames * size.w * size.h * 4)} MB of memory`);
  return 0;
}

main().then((code) => { process.exitCode = code; }, (e) => { console.error('FAIL', e.message); process.exitCode = 2; });
