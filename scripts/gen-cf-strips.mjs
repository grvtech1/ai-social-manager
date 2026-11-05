// Generate review strips for the countdown-flip effect.
//
// Usage: node --disable-warning=ExperimentalWarning scripts/gen-cf-strips.mjs [outDir]
//   outDir   argv[0], else env CF_STRIPS_DIR, else <temp folder>/countdown-flip-strips
//   CF_REF_STRIP    optional path of a reference strip PNG (enables the side-by-side sheet)
//   CF_REAL_FRAME   optional path of a real video frame PNG (enables the "on a real frame" entrance strips)
// Nothing is written on import; the work runs only when this file is started directly.
//
// Per style (blue / pink / neo):
//   - contact sheet (3 frames) on grey, 12-frame entrance strip on grey (and on a real frame when given)
//   - one strip per event: <style>-flip1-phase1/phase2, flip2-phase1/phase2, hold-float, exit (all on grey)

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import { move } from '../src/moves/lib/countdown-flip.js';
import { cardStyle } from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths } from '../src/media/fonts.js';

const GREY = '#7a7a7a';
const FPS = 30;
const D = 5.0;
const NORMAL = { from: 3 };
const EVT_D = 5.0;
const EVT_FT1 = 1.0;
const EVT_FT2 = 2.2;
const FLIP_DUR = 9 / FPS;
const EVT_PARAMS = { from: 3, flipTimes: [EVT_FT1, EVT_FT2] };

/** Output folder: first argument, else CF_STRIPS_DIR, else a folder in the temp directory. */
export function resolveOutDir(env = process.env, argv = process.argv.slice(2)) {
  return argv[0] || env.CF_STRIPS_DIR || path.join(os.tmpdir(), 'countdown-flip-strips');
}

const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});
const svgToPng = (svg) => new Resvg(svg, RESVG_OPTS()).render().asPng();
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const frameAt = (t, d, params, tokens) => svgToPng(move.frame(t, d, params, tokens));

// A horizontal strip of frames. bgArg is a colour string or a PNG buffer (real video frame).
function makeStrip(outFile, params, tokens, frameTimes, d, bgArg, title) {
  const { w: FW, h: FH } = move.size(params, tokens);
  const GAP = 6, PAD = 12, TOP = 36, BOT = 20;
  const N = frameTimes.length;
  const W = FW * N + GAP * (N - 1) + PAD * 2;
  const H = FH + TOP + BOT + PAD * 2;
  const isBgPng = Buffer.isBuffer(bgArg);
  const bgFill = isBgPng ? GREY : (bgArg || GREY);
  const textCol = isBgPng ? '#ffffff' : '#111111';

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}">`;
  if (isBgPng) {
    svg += `<image href="data:image/png;base64,${bgArg.toString('base64')}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>`;
    svg += `<rect width="${W}" height="${H}" fill="rgba(0,0,0,0.3)"/>`;
  } else {
    svg += `<rect width="${W}" height="${H}" fill="${bgFill}" rx="12"/>`;
  }
  svg += `<text x="${W / 2}" y="${PAD + 22}" font-family="Inter" font-weight="700" font-size="15" fill="${textCol}" text-anchor="middle">${esc(title)}</text>`;
  for (let i = 0; i < N; i += 1) {
    const { t, label } = frameTimes[i];
    const x = PAD + i * (FW + GAP);
    const y = TOP + PAD;
    svg += `<rect x="${x}" y="${y}" width="${FW}" height="${FH}" fill="${bgFill}"/>`;
    svg += `<image href="data:image/png;base64,${frameAt(t, d, params, tokens).toString('base64')}" x="${x}" y="${y}" width="${FW}" height="${FH}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${FW}" height="${FH}" fill="none" stroke="#888888" stroke-width="1" rx="2"/>`;
    svg += `<text x="${x + FW / 2}" y="${y + FH + 14}" font-family="Inter" font-size="11" fill="${textCol}" text-anchor="middle">${esc(label)}</text>`;
  }
  svg += '</svg>';
  const out = svgToPng(svg);
  fs.writeFileSync(outFile, out);
  return out;
}

const entranceFrameTimes = () => Array.from({ length: 12 }, (_, i) => ({ t: i / 20, label: `f${i}` }));
const contactFrameTimes = (d) => [
  { t: 0, label: 't=0 entrance' },
  { t: d * 0.4, label: `t=${(d * 0.4).toFixed(2)}s hold` },
  { t: d - 0.3, label: `t=${(d - 0.3).toFixed(2)}s pre-exit` },
];
const run = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const EVENTS = {
  'flip1-phase1': run(5, (i) => ({ t: EVT_FT1 + i / FPS, label: `f${i}` })),
  'flip1-phase2': run(5, (i) => ({ t: EVT_FT1 + (5 + i) / FPS, label: `f${5 + i}` })),
  'flip2-phase1': run(5, (i) => ({ t: EVT_FT2 + i / FPS, label: `f${i}` })),
  'flip2-phase2': run(5, (i) => ({ t: EVT_FT2 + (5 + i) / FPS, label: `f${5 + i}` })),
  'hold-float': run(8, (i) => ({ t: EVT_FT1 + FLIP_DUR + 0.1 + i * 0.1, label: `h${i}` })),
  exit: run(7, (i) => ({ t: EVT_D - 0.25 + i * (0.25 / 6), label: `e${i}` })),
};

function readOptional(file) {
  if (!file) return null;
  try { return fs.readFileSync(file); } catch { return null; }
}

// Reference (top) over ours (bottom) so the two can be compared by eye.
function sideBySide(outFile, refBuf, tokens) {
  const { w: FW, h: FH } = move.size(NORMAL, tokens);
  const GAP = 6, PAD = 12, TOP = 36, BOT = 20, N = 8;
  const stripW = FW * N + GAP * (N - 1) + PAD * 2;
  const stripH = FH + TOP + BOT + PAD * 2;
  let ours = `<svg xmlns="http://www.w3.org/2000/svg" width="${stripW}" height="${stripH}"><rect width="${stripW}" height="${stripH}" fill="${GREY}" rx="12"/>`;
  ours += `<text x="${stripW / 2}" y="${PAD + 22}" font-family="Inter" font-weight="700" font-size="15" fill="#111" text-anchor="middle">OUR countdown-flip blue, 8f entrance (grey)</text>`;
  for (let i = 0; i < N; i += 1) {
    const x = PAD + i * (FW + GAP);
    const y = TOP + PAD;
    ours += `<rect x="${x}" y="${y}" width="${FW}" height="${FH}" fill="${GREY}"/>`;
    ours += `<image href="data:image/png;base64,${frameAt(i / 20, D, NORMAL, tokens).toString('base64')}" x="${x}" y="${y}" width="${FW}" height="${FH}"/>`;
    ours += `<text x="${x + FW / 2}" y="${y + FH + 14}" font-family="Inter" font-size="11" fill="#111" text-anchor="middle">f${i}</text>`;
  }
  ours += '</svg>';
  const REF_H = 220, LH = 30;
  const combW = Math.max(stripW, 900);
  const combH = LH + REF_H + LH + stripH + LH + 20;
  const ourY = LH * 2 + 4 + REF_H + LH;
  let c = `<svg xmlns="http://www.w3.org/2000/svg" width="${combW}" height="${combH}"><rect width="${combW}" height="${combH}" fill="#3a3a3a"/>`;
  c += `<text x="${combW / 2}" y="22" font-family="Inter" font-weight="700" font-size="16" fill="#fff" text-anchor="middle">Reference vs our countdown-flip</text>`;
  c += `<text x="12" y="${LH * 2}" font-family="Inter" font-size="13" font-weight="600" fill="#f0c060">REFERENCE: counter badges (hard-cut swaps, no flip animation, no float)</text>`;
  c += `<image href="data:image/png;base64,${refBuf.toString('base64')}" x="0" y="${LH * 2 + 4}" width="${combW}" height="${REF_H}" preserveAspectRatio="xMidYMid meet"/>`;
  c += `<text x="12" y="${ourY - 8}" font-family="Inter" font-size="13" font-weight="600" fill="#60c0f0">OURS: animated pop entrance, 9-frame split-flap, float, 0.2 s fade exit</text>`;
  c += `<image href="data:image/png;base64,${svgToPng(ours).toString('base64')}" x="0" y="${ourY}" width="${stripW}" height="${stripH}" preserveAspectRatio="xMinYMin meet"/></svg>`;
  fs.writeFileSync(outFile, svgToPng(c));
}

/** Write every strip into outDir. Returns the list of files written. */
export function generate(outDir, env = process.env) {
  fs.mkdirSync(outDir, { recursive: true });
  const realFrame = readOptional(env.CF_REAL_FRAME);
  const refStrip = readOptional(env.CF_REF_STRIP);
  const styles = ['blue', 'pink', 'neo'].map((id) => ({ id, tokens: styleTokens(cardStyle(id)) }));
  for (const { id, tokens } of styles) {
    makeStrip(path.join(outDir, `${id}-contact-grey.png`), NORMAL, tokens, contactFrameTimes(D), D, GREY, `countdown-flip ${id}: contact (grey)`);
    makeStrip(path.join(outDir, `${id}-entrance-grey.png`), NORMAL, tokens, entranceFrameTimes(), D, GREY, `countdown-flip ${id}: 12f entrance (grey)`);
    if (realFrame) {
      makeStrip(path.join(outDir, `${id}-entrance-real.png`), NORMAL, tokens, entranceFrameTimes(), D, realFrame, `countdown-flip ${id}: 12f entrance (real frame)`);
    }
    for (const [name, frames] of Object.entries(EVENTS)) {
      makeStrip(path.join(outDir, `${id}-${name}-grey.png`), EVT_PARAMS, tokens, frames, EVT_D, GREY, `countdown-flip ${id}: ${name}`);
    }
  }
  if (refStrip) sideBySide(path.join(outDir, 'side-by-side-ref-vs-ours.png'), refStrip, styles[0].tokens);
  return fs.readdirSync(outDir).sort();
}

// Run only when started directly, never on import.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const outDir = resolveOutDir();
  process.stdout.write(`writing to ${outDir}\n`);
  for (const f of generate(outDir)) process.stdout.write(`  ${f}\n`);
}
