// Stand-in for src/media/matte-rvm.py in tests: speaks the same protocol (JSON request on stdin,
// JSON-line events on stdout) and writes a full-size matte (a white box on black, the middle half
// of the frame) with FFmpeg, as long as the clip. FAKE_RVM_FAIL=1 makes it report an error
// instead, as a worker without a GPU might.
import { spawnSync } from 'node:child_process';

const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
let text = '';
for await (const chunk of process.stdin) text += chunk;
const req = JSON.parse(text);
if (process.env.FAKE_RVM_FAIL === '1') {
  say({ event: 'error', message: 'CUDA error: no kernel image is available' });
  process.exit(1);
}
// FAKE_RVM_SLOW=1: a cut-out that takes a minute (to see a cancelled job stop it).
if (process.env.FAKE_RVM_SLOW === '1') await new Promise((resolve) => { setTimeout(resolve, 60_000); });
say({ event: 'loaded', ms: 5, device: 'cuda' });
const { width: w, height: h, fps } = req;
const r = spawnSync(req.ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-i', req.video, '-an', '-vf', `fps=${fps},scale=${w}:${h},drawbox=x=0:y=0:w=${w}:h=${h}:color=black:t=fill,drawbox=x=${w / 4}:y=${h / 4}:w=${w / 2}:h=${h / 2}:color=white:t=fill,format=gray`, '-c:v', 'ffv1', req.out]);
if (r.status !== 0) {
  say({ event: 'error', message: String(r.stderr).slice(0, 300) });
  process.exit(1);
}
say({ event: 'done', frames: Math.round(1.5 * fps), ms: 20, engine: 'rvm-resnet50', youLuma: 140, roomLuma: 60, youTones: { shadows: 40, mids: 120, highlights: 210 }, size: [w, h], prefilter: req.prefilter ?? null });
