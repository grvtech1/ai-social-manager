// review.mjs <video.mp4> <spec> --out dir [--every 0.5] [--no-crops] [--no-strips] [--no-events]
// Everything a reviewer / jury needs, cut from an ALREADY RENDERED mp4 (no browser, no re-render; an 81 s reel takes about a minute):
//   sheet-NN.jpg      contact sheet, one tile per --every seconds (default 0.5), 10 x 6 tiles per page, time burned into every tile
//   strips/           0.1 s strips: beat-<id>.jpg (-0.1 .. +0.4 s around every beat start) and ev-<t>.jpg (-0.1 .. +0.3 s around every sub-event)
//   crops/            1:1 crops per beat: headline band, hero first look (+0.3 s), presenter hand/mouth area (+0.5 s), fact-chip stack when the beat has chips
//   flags.json + review.md   what to look at first: STILL, LOW2S, FLASH, HARDFLIP (lib/reviewflags.mjs) with the beat and the sheet tile of each
// Exit 0 = nothing flagged, 1 = flags found (advisory: make.mjs only fails on it with --strict-review). Works for 540x960 previews (crops are scaled).
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import { FFMPEG, SYSFONT } from './lib/paths.mjs';
import { loadSpec } from './lib/spec.mjs';
import { probeVideo } from './lib/ff.mjs';
import { lumaSeries } from './lib/series.mjs';
import { flagsFromSeries } from './lib/reviewflags.mjs';
import { isInside } from './lib/specpaths.mjs';

const args = process.argv.slice(2), opt = (k, d = null) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const FONT = SYSFONT;                                   // the system font for the time labels (lib/paths.mjs: <WINDIR>/Fonts/arial.ttf, or REEL_SYSFONT); null = no labels
const ff = (a) => { const r = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', ...a], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(`ffmpeg ${a.slice(0, 6).join(' ')}...: ${r.stderr.slice(0, 200)}`); };
const fix = (t) => Math.max(0, +t.toFixed(3));
/** the file `name` directly inside `dir`. Beat ids are spec text and become file names (beat-<id>.jpg, <id>-hero.jpg): a "../" in one must not move a write out of the review folder (fix round 1, Opus M1) */
export function outPath(dir, name) {
  const f = path.join(dir, name), rel = path.relative(dir, f);
  if (!isInside(dir, f) || !rel || /[\\/]/.test(rel)) throw new Error(`refusing to write ${JSON.stringify(name)}: that path is outside ${dir}`);
  return f;
}
// strips and crops are hundreds of small ffmpeg runs, each decoding from the previous keyframe: run them 4 at a time (an 81 s reel: 200 s -> about 1 min)
function pool(jobs, n = Math.min(4, os.cpus().length)) {
  let next = 0, failed = null;
  const worker = async () => {
    while (next < jobs.length && !failed) {
      const a = jobs[next++];
      await new Promise((res) => { const p = spawn(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', ...a], { stdio: ['ignore', 'ignore', 'pipe'] }); let e = ''; p.stderr.on('data', (d) => { e += d; }); p.on('close', (c) => { if (c !== 0) failed = new Error(`ffmpeg ${a.slice(0, 6).join(' ')}...: ${e.slice(0, 200)}`); res(); }); });
    }
  };
  return Promise.all(Array.from({ length: n }, worker)).then(() => { if (failed) throw failed; });
}

export async function review({ video, S, outDir, every = 0.5, crops = true, strips = true, events = true }) {
  const info = probeVideo(video), sc = info.w / 1080, dur = info.dur;
  fs.mkdirSync(outDir, { recursive: true });
  const beats = S.raw.beats || [];
  const beatAt = (t) => beats.find((b) => t >= b.a - 1e-6 && t < b.b)?.id ?? '-';
  // 1 flags from the series
  const ser = lumaSeries(video);
  const flags = flagsFromSeries(ser).map((f) => ({ ...f, beat: beatAt(f.t), tile: Math.floor(f.t / every) }));
  flags.forEach((f) => { f.sheet = `sheet-${String(Math.floor(f.tile / 60) + 1).padStart(2, '0')}.jpg`; f.pos = `row ${Math.floor((f.tile % 60) / 10) + 1}, col ${(f.tile % 10) + 1}`; });
  // 2 contact sheet
  const label = FONT && fs.existsSync(FONT) ? `,drawtext=fontfile='${FONT.replace(/\\/g, '/').replace(':', '\\:')}':text='%{pts\\:hms}':x=6:y=6:fontsize=26:fontcolor=white:box=1:boxcolor=black@0.6` : '';
  for (const f of fs.readdirSync(outDir)) if (/^sheet-\d+\.jpg$/.test(f)) fs.rmSync(path.join(outDir, f));
  ff(['-i', video, '-vf', `fps=${1 / every},scale=216:384${label},tile=10x6`, '-q:v', '4', path.join(outDir, 'sheet-%02d.jpg')]);
  // 3 strips around beat starts and sub-events: cut from a small all-intra 10 fps proxy (made in one pass), so every strip is a fast seek, not a decode from the last keyframe
  let nStrips = 0; const jobs = [], tmp = path.join(outDir, '.tmp');
  fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
  if (strips) {
    const sd = path.join(outDir, 'strips'); fs.mkdirSync(sd, { recursive: true });
    const proxy = path.join(tmp, 'proxy.mp4');
    ff(['-i', video, '-vf', 'fps=10,scale=216:384', '-c:v', 'libx264', '-g', '1', '-crf', '20', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-an', proxy]);
    const strip = (name, t0, n) => { jobs.push(['-ss', String(fix(t0)), '-i', proxy, '-frames:v', '1', '-vf', `tile=${n}x1`, '-q:v', '4', outPath(sd, name)]); nStrips++; };
    beats.forEach((b) => { if (b.a < dur) strip(`beat-${b.id}.jpg`, b.a - 0.1, 6); if (events) (b.events || []).forEach((e) => { if (e < dur - 0.3) strip(`ev-${e.toFixed(2)}.jpg`, e - 0.1, 5); }); });
  }
  // 4 1:1 crops: every needed full-size frame is pulled out in ONE decode pass (select), then cropped from the png
  let nCrops = 0;
  if (crops) {
    const cd = path.join(outDir, 'crops'); fs.mkdirSync(cd, { recursive: true });
    const want = [];                                                            // { name, n (frame), rect }
    const add = (name, t, rect) => want.push({ name, n: Math.min(Math.round(info.fps * dur) - 1, Math.max(0, Math.round(t * info.fps))), rect });
    beats.forEach((b) => {
      if (b.b - b.a < 0.6 || b.a >= dur) return;
      add(`${b.id}-headline.jpg`, (b.a + b.b) / 2, [0, 0, 1080, 330]);
      add(`${b.id}-hero.jpg`, b.a + 0.3, [0, 330, 1080, 870]);
      add(`${b.id}-presenter.jpg`, b.a + 0.5, [400, 1300, 680, 620]);
      if ((b.chips || []).length) add(`${b.id}-chips.jpg`, (b.a + b.b) / 2, [0, 1040, 560, 340]);
    });
    const frames = [...new Set(want.map((w) => w.n))].sort((x, y) => x - y);
    if (frames.length) {
      ff(['-i', video, '-vf', `select='${frames.map((n) => `eq(n\,${n})`).join('+')}'`, '-fps_mode', 'passthrough', '-frames:v', String(frames.length), path.join(tmp, 'f%05d.png')]);
      for (const w of want) {
        const [x, y, cw, ch] = w.rect, png = path.join(tmp, `f${String(frames.indexOf(w.n) + 1).padStart(5, '0')}.png`);
        jobs.push(['-i', png, '-vf', `crop=${Math.round(cw * sc)}:${Math.round(ch * sc)}:${Math.round(x * sc)}:${Math.round(y * sc)}`, '-q:v', '2', outPath(cd, w.name)]); nCrops++;
      }
    }
  }
  await pool(jobs);
  fs.rmSync(tmp, { recursive: true, force: true });
  const out = { video, size: `${info.w}x${info.h}`, dur, every, sheets: fs.readdirSync(outDir).filter((f) => /^sheet-\d+\.jpg$/.test(f)).length, strips: nStrips, crops: nCrops, flags };
  fs.writeFileSync(path.join(outDir, 'flags.json'), JSON.stringify(out, null, 1));
  const md = [`# review: ${path.basename(video)} (${out.size}, ${dur.toFixed(1)} s)`, '',
    `- contact sheets: ${out.sheets} page(s), one tile per ${every} s, time on every tile (10 x 6 tiles per page)`, `- strips: ${nStrips} (strips/), 1:1 crops: ${nCrops} (crops/)`, '',
    flags.length ? `## ${flags.length} flag(s): look at these first` : '## no flags', '',
    ...flags.map((f) => `- **${f.kind}** ${f.t.toFixed(1)} s [beat ${f.beat}] ${f.msg}  (${f.sheet}, ${f.pos})`), ''].join('\n');
  fs.writeFileSync(path.join(outDir, 'review.md'), md);
  return out;
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  try {
    const [video, spec] = args;
    if (!video || !spec || !opt('out')) { console.error('usage: node review.mjs <video.mp4> <spec> --out dir [--every 0.5] [--no-crops] [--no-strips] [--no-events]'); process.exit(2); }
    const t0 = Date.now(), r = await review({ video, S: loadSpec(spec), outDir: path.resolve(opt('out')), every: parseFloat(opt('every', '0.5')), crops: !args.includes('--no-crops'), strips: !args.includes('--no-strips'), events: !args.includes('--no-events') });
    console.log(`review: ${r.sheets} sheet page(s), ${r.strips} strips, ${r.crops} crops, ${r.flags.length} flag(s) in ${((Date.now() - t0) / 1000).toFixed(1)} s -> ${path.resolve(opt('out'))}`);
    r.flags.slice(0, 12).forEach((f) => console.log(`  ${f.kind} ${f.t.toFixed(1)} s [${f.beat}] ${f.msg}`));
    if (r.flags.length > 12) console.log(`  ... ${r.flags.length - 12} more in review.md`);
    process.exit(r.flags.length ? 1 : 0);
  } catch (e) { console.error('FAIL', e.message); process.exit(2); }
}
