// Stand-in for src/media/matte-rvm.py in tests, like fake-rvm-worker.mjs, but the matte has a person's anatomy: a head, a
// narrower neck, then wide shoulders (a white shape on black). The app can measure head top and neck from it
// (src/media/silhouette.js), which the plain white box of the other stand-in cannot give.
import { spawnSync } from 'node:child_process';

const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
let text = '';
for await (const chunk of process.stdin) text += chunk;
const req = JSON.parse(text);
say({ event: 'loaded', ms: 5, device: 'cuda' });
const { width: w, height: h, fps } = req;
const box = (x0, y0, x1, y1) => `drawbox=x=${Math.round(w * x0)}:y=${Math.round(h * y0)}:w=${Math.round(w * (x1 - x0))}:h=${Math.round(h * (y1 - y0))}:color=white:t=fill`;
const shape = [box(0.31, 0.3, 0.69, 0.72), box(0.41, 0.72, 0.59, 0.76), box(0.06, 0.76, 0.94, 1)].join(',');
const r = spawnSync(req.ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-i', req.video, '-an', '-vf', `fps=${fps},scale=${w}:${h},drawbox=x=0:y=0:w=${w}:h=${h}:color=black:t=fill,${shape},format=gray`, '-c:v', 'ffv1', req.out]);
if (r.status !== 0) {
  say({ event: 'error', message: String(r.stderr).slice(0, 300) });
  process.exit(1);
}
say({ event: 'done', frames: Math.round(1.5 * fps), ms: 20, engine: 'rvm-resnet50', youLuma: 140, roomLuma: 60, youTones: { shadows: 40, mids: 120, highlights: 210 }, size: [w, h], prefilter: req.prefilter ?? null });
