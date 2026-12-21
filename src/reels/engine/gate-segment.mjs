// gate-segment.mjs <segment.mp4> --spec <spec> [--from s] [--reports r.json] [--full]
// Runs automatically after every rendered segment (render.mjs) and by hand on any mp4. Cheap: ffmpeg decodes + plain maths, no browser.
// Fails (exit 1, first bad timecode printed) on: motion mean < 6/255, a frozen run > 1 s, background luma of a beat outside its theme range
// (paper 0.82-0.95, dark 0.03-0.12), a black/blank frame, changes/min < 40 (rolling 16 s window), a frozen presenter, a text box outside the
// safe zones / overflowing / under the minimum size, a presenter bottom row (y1919) that is not flush.
import fs from 'node:fs';
import path from 'node:path';
import { loadSpec, pageSpec } from './lib/spec.mjs';
import { gateSegment } from './lib/gate.mjs';
import { probeVideo } from './lib/ff.mjs';
import { renderProfile } from './lib/shot-profile.mjs';

export function printGate(g, label = '') {
  const m = g.metrics;
  console.log(`gate ${label} from ${m.from}s (${m.dur}s): motion ${m.motionMean}/255 (low 2s ${m.motionLow2s}), still ${m.longestStillS}s, changes ${m.changesPerMin}/min over ${m.changeWindowS}s, presenter motion ${m.presenterMotion}, row1919 min ${m.presenterRowMinPx}px, luma ${(m.beats || []).map((b) => `${b.id}:${b.luma}`).join(' ')}`);
  g.failures.forEach((f) => console.log(`  FAIL ${f.check}${f.t !== null ? ' @' + f.t.toFixed(2) + 's' : ''}: ${f.msg}`));
  console.log(g.ok ? 'GATE OK' : `GATE FAIL: first bad timecode ${g.failures.find((f) => f.t !== null)?.t ?? '(whole segment)'} s`);
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const a = process.argv.slice(2), opt = (k, d = null) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
  try {
    const file = a[0], S = loadSpec(opt('spec')), ps = pageSpec(S);
    const info = probeVideo(file);
    const reports = opt('reports') ? JSON.parse(fs.readFileSync(opt('reports'), 'utf8')) : [];
    const g = gateSegment({ file, from: parseFloat(opt('from', '0')), ps, reports, fps: info.fps, dur: info.dur, profile: renderProfile(S.raw).profile });   // a shot spec: the shot gate, as render.mjs runs it
    printGate(g, path.basename(file));
    process.exit(g.ok ? 0 : 1);
  } catch (e) { console.error('FAIL', e.message); process.exit(2); }
}
