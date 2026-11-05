// Generate PNG contact sheets: each move at 3 times side by side.
// Generates normal + stress params for blue / pink / neo styles.
// Run: node --disable-warning=ExperimentalWarning scripts/gen-moves-sheets.mjs
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move as progressChip } from '../src/moves/lib/progress-chip.js';
import { move as checklist } from '../src/moves/lib/checklist.js';
import { move as stepCard } from '../src/moves/lib/step-card.js';
import { move as countUp } from '../src/moves/lib/count-up.js';
import { move as workflowCard } from '../src/moves/lib/workflow-card.js';
import { move as chapterDots } from '../src/moves/lib/chapter-dots.js';
import { move as commentCta } from '../src/moves/lib/comment-cta.js';
import { move as infoCard } from '../src/moves/lib/info-card.js';
import { move as typeReveal } from '../src/moves/lib/type-reveal.js';
import { move as codeCard } from '../src/moves/lib/code-card.js';
import { move as dotGrid } from '../src/moves/lib/dot-grid.js';
import { move as kineticWord } from '../src/moves/lib/kinetic-word.js';
import { move as appleToggles } from '../src/moves/lib/apple-toggles.js';
import { move as tapeLabel } from '../src/moves/lib/tape-label.js';
import { move as countdownFlip } from '../src/moves/lib/countdown-flip.js';
import { move as hugeStrike } from '../src/moves/lib/huge-strike.js';
import { cardStyle } from '../src/media/card-style.js';
import os from 'node:os';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths } from '../src/media/fonts.js';

const OUT = process.env.MOVES_REVIEW_DIR ?? path.join(os.tmpdir(), 'moves-review');
fs.mkdirSync(OUT, { recursive: true });

const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo')) },
];
const DURATION = 3.0;

// ── params: normal + stress ───────────────────────────────────────────────────
const MOVE_SPECS = [
  {
    move: progressChip,
    normal: { current: 2, total: 5, label: 'Step' },
    stress: { current: 5, total: 10, label: 'Step' },
  },
  {
    move: checklist,
    normal: { items: ['Login mat karo', 'Card details mat dena', 'Har step check karo'] },
    stress: {
      items: [
        'Pehla kaam: Apna Google account open karo',
        'Doosra kaam: Settings mein jaao phir click karo',
        'Teesra kaam: Privacy section dhundo seedha',
        'Chautha kaam: Permissions review karo ek baar',
        'Paanch: Save karo aur bahar aao dhyan se',
      ],
    },
  },
  {
    move: stepCard,
    normal: { step: 2, total: 5, label: 'Prompt likho' },
    stress: { step: 3, total: 5, label: 'Yeh ek bahut lamba step label hai jo fit hona chahiye' },
  },
  {
    move: countUp,
    normal: { to: 40000 },
    stress: { to: 12000000, unit: '₹' },
  },
  {
    move: workflowCard,
    normal: { steps: ['Idea', 'Script', 'Publish'] },
    stress: { steps: ['Research karo', 'Script likhna', 'Video record', 'Edit aur cut'] },
  },
  {
    move: chapterDots,
    normal: { current: 2, total: 5 },
    stress: { current: 5, total: 5 },
  },
  {
    move: commentCta,
    normal: { keyword: 'SKILLS' },
    stress: { keyword: 'EKS', ctaLine: 'GitHub link niche hai' },
  },
  {
    move: infoCard,
    normal: { headline: 'ChatGPT', bullets: ['Ek AI chatbot hai', 'OpenAI ne banaya'] },
    stress: {
      headline: 'Kubernetes',
      bullets: [
        'Container orchestration platform hai',
        'Google ne open-source kiya 2014 mein',
        'Production mein pods aur services manage karta hai',
      ],
    },
  },
  {
    move: typeReveal,
    normal: { word1: 'ONE', word2: 'FOLDER' },
    stress: { word1: 'EVERY', word2: 'KIND' },
  },
  {
    move: codeCard,
    normal: {
      lines: [
        'const limit = params.limit ?? 10;',
        'const rows  = store.getAll();',
        'const active = rows.filter(r =>',
        '  r.enabled === true',
        ');',
        'return active.slice(0, limit);',
      ],
      language: 'javascript',
    },
    stress: {
      lines: [
        'import os',
        'data = os.listdir(".")',
        'for f in data:',
        '    print(f)',
      ],
      language: 'python',
      highlightLine: 1,
    },
  },
  {
    move: dotGrid,
    normal: { value: 10 },
    stress: { value: 235, total: 500, label: 'tools indexed' },
  },
  {
    move: kineticWord,
    normal: {
      words:     [{ text: 'HAR', isAccent: false }, { text: 'BEAT', isAccent: true }, { text: 'EK', isAccent: false }], // hinglish-ok: demo beat words for M11 review sheet
      wordTimes: [{ start: 0.0, duration: 0.5 }, { start: 0.6, duration: 0.5 }, { start: 1.2, duration: 0.5 }],
    },
    stress: {
      words:     [
        { text: 'SIRF', isAccent: false }, // hinglish-ok: stress-test multi-word beat sequence
        { text: '40',   isAccent: true  },
        { text: 'HAZAAR', isAccent: false },
        { text: 'RUPAY', isAccent: true  },
      ],
      wordTimes: [
        { start: 0.0, duration: 0.3 },
        { start: 0.4, duration: 0.3 },
        { start: 0.8, duration: 0.3 },
        { start: 1.2, duration: 0.3 },
      ],
    },
  },
  {
    move: appleToggles,
    normal: { rows: ['2FA', 'Auto-update'], ticks: [0.45, 0.79] },
    stress: {
      rows:  ['Screen Lock', 'Auto-update', 'Location', 'Notifications', 'Bluetooth'],
      ticks: [0.45, 0.79, 1.13, 1.47, 1.81],
      off:   [2, 4],
    },
  },
  {
    move: tapeLabel,
    normal: { text: 'AI se ho raha hai' }, // hinglish-ok: on-video label text demo
    stress: { text: 'Danfoss ke mutabik: v3.1', angle: -2.0 }, // hinglish-ok: on-video sourced claim demo
  },
  {
    move: countdownFlip,
    normal: { from: 3 },
    stress: { from: 5, label: '5 steps' }, // hinglish-ok: on-video label for review sheet
  },
  {
    move: hugeStrike,
    normal: { text: 'WRONG' },
    stress: { text: 'VIRAL', replacement: 'ORGANIC', at: 0.5 }, // hinglish-ok: on-video myth-bust content
  },
];

// ── render helpers ────────────────────────────────────────────────────────────
const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});
const svgToPng = (svg) => new Resvg(svg, RESVG_OPTS()).render().asPng();
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function makeSheet(m, params, tokens, filename) {
  const d = DURATION;
  const times = [0.0, d * 0.5, d * 0.95];
  const labels = [`t=0s`, `t=${(d * 0.5).toFixed(1)}s`, `t=${(d * 0.95).toFixed(2)}s`];
  const size = m.size(params, tokens);

  const GAP = 20;
  const TOP_H = 44;
  const BOT_H = 26;
  const PAD = 20;
  const frameW = size.w;
  const frameH = size.h;
  const sheetW = frameW * 3 + GAP * 2 + PAD * 2;
  const sheetH = frameH + TOP_H + BOT_H + PAD * 2;

  const pngs = times.map((t) => svgToPng(m.frame(t, d, params, tokens)));

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="#DDE1EA" rx="14"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 28}" font-family="Inter" font-weight="800" font-size="22" fill="#1A1F36" text-anchor="middle">${esc(m.id)} — ${esc(filename.replace(`${m.id}-`, '').replace('.png', ''))}</text>`;

  pngs.forEach((png, i) => {
    const x = PAD + i * (frameW + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="none" stroke="#9BA3B4" stroke-width="1.5" rx="3"/>`;
    svg += `<text x="${x + frameW / 2}" y="${y + frameH + 20}" font-family="Inter" font-weight="500" font-size="14" fill="#5A6070" text-anchor="middle">${esc(labels[i])}</text>`;
  });

  svg += '</svg>';
  const sheet = svgToPng(svg);
  const outPath = path.join(OUT, filename);
  fs.writeFileSync(outPath, sheet);
  console.log(`  ${filename}  ${sheet.length} bytes  (${frameW}×${frameH} per frame)`);
}

// ── entrance strip (12 frames, 0–0.6 s at 20 fps) ────────────────────────────
// Two variants per move+style: navy (#1A1F36) and grey (#7a7a7a) backgrounds.
// Grey allows inspection of neo's black outline and hard-offset shadow.
function makeEntranceStrip(m, params, tokens, filename, bgColor = '#1A1F36') {
  const FPS = 20;
  const FRAMES = 12;
  const d = 3.0; // total clip duration (entrance is first 0.6 s)
  const times = Array.from({ length: FRAMES }, (_, i) => i / FPS);
  const size = m.size(params, tokens);

  const GAP = 6;
  const TOP_H = 36;
  const BOT_H = 20;
  const PAD = 12;
  const frameW = size.w;
  const frameH = size.h;
  const sheetW = frameW * FRAMES + GAP * (FRAMES - 1) + PAD * 2;
  const sheetH = frameH + TOP_H + BOT_H + PAD * 2;
  const labelColor = bgColor === '#1A1F36' ? '#DDE1EA' : '#111111';
  const borderColor = bgColor === '#1A1F36' ? '#3A4060' : '#AAAAAA';

  const pngs = times.map((t) => svgToPng(m.frame(t, d, params, tokens)));

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${bgColor}" rx="12"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 22}" font-family="Inter" font-weight="700" font-size="17" fill="${labelColor}" text-anchor="middle">${esc(m.id)} entrance — ${esc(filename.replace(`${m.id}-`, '').replace('-entrance.png', '').replace('-grey', ''))} (12f @ 20fps)</text>`;

  pngs.forEach((png, i) => {
    const x = PAD + i * (frameW + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    // Draw background colour behind each frame so the card's transparency is visible.
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="${bgColor}"/>`;
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="none" stroke="${borderColor}" stroke-width="1" rx="2"/>`;
    svg += `<text x="${x + frameW / 2}" y="${y + frameH + 14}" font-family="Inter" font-weight="400" font-size="11" fill="${labelColor}" text-anchor="middle">f${i}</text>`;
  });

  svg += '</svg>';
  const strip = svgToPng(svg);
  const outPath = path.join(OUT, filename);
  fs.writeFileSync(outPath, strip);
  console.log(`  ${filename}  ${strip.length} bytes  (${sheetW}×${sheetH})`);
}

console.log('Generating contact sheets (normal + stress, 3 styles)...');
let total = 0;
for (const { move: m, normal, stress } of MOVE_SPECS) {
  for (const { id: styleId, tokens } of STYLES) {
    for (const [label, params] of [['normal', normal], ['stress', stress]]) {
      const filename = `${m.id}-${styleId}-${label}.png`;
      try {
        makeSheet(m, params, tokens, filename);
        total += 1;
      } catch (err) {
        console.error(`  ${filename}: FAILED: ${err.message}`);
        console.error(err.stack);
      }
    }
  }
}
console.log(`Done. ${total} standard sheets.`);

console.log('\nGenerating entrance strips (12f @ 20fps, normal params, 3 styles × 2 backgrounds)...');
let strips = 0;
for (const { move: m, normal } of MOVE_SPECS) {
  for (const { id: styleId, tokens } of STYLES) {
    // Navy strip (original)
    const filenameNavy = `${m.id}-${styleId}-entrance.png`;
    try {
      makeEntranceStrip(m, normal, tokens, filenameNavy, '#1A1F36');
      strips += 1;
    } catch (err) {
      console.error(`  ${filenameNavy}: FAILED: ${err.message}`);
    }
    // Grey strip — lets neo outline and shadow be inspected (black on grey is visible)
    const filenameGrey = `${m.id}-${styleId}-entrance-grey.png`;
    try {
      makeEntranceStrip(m, normal, tokens, filenameGrey, '#7a7a7a');
      strips += 1;
    } catch (err) {
      console.error(`  ${filenameGrey}: FAILED: ${err.message}`);
    }
  }
}
console.log(`Done. ${strips} entrance strips → ${OUT}`);
