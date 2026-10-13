// Exciting covers (14 Oct): two looks next to "pro", under the same rules. His cut-out is the take's own pixels:
// never upscaled, regraded or retouched. It may only move DOWN, so his face sits inside every platform crop (words
// and face within SAFE, y 420–1500), unless his hair touches the top of the take (moving would show a flat cut).
//   blast: sunburst rays from behind his head, the accent word on a yellow slab, a comic-burst badge, and a red
//          arrow from the words to the topic prop.
//   depth: the accent word huge behind his head (like the video's opening title); the whole line under his chin.
import { measure } from './fonts.js';
import { H, W } from './slides.js';
import { SAFE, fitWords, parseLine, personSvg } from './thumbnail.js';
import { THEMES, propSvg } from './thumb-props.js';

export const EXCITING_LOOKS = Object.freeze(['blast', 'depth']);
const ACCENT = '#FFD400';
const INK = '#111111';
const RED = '#FF2D2D';
const WEIGHT = 800;
const LINE_HEIGHT = 1.08;
const FONT = "Inter, 'Noto Sans Devanagari'";
const HAIR_TOP_MIN = 250; // Instagram's profile grid shows y 240–1680: his hair stays inside it
const MIN_WORDS_ROOM = 230; // two lines at the smallest readable size
const PROP_MAX = 400;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const r = (v) => Math.round(v);

/**
 * How far his cut-out moves down: only as far as his hair needs to clear Instagram's grid crop (the words keep
 * the room under his chin), never up (his body would stop above the bottom edge), never so far that two lines of
 * words no longer fit, and not at all when his hair touches the top of the take.
 */
export function personShift({ face, topTouch = false }) {
  if (topTouch) return 0;
  const wanted = HAIR_TOP_MIN - (face.cy - face.h * 0.75); // hair ≈ a quarter face-height above the forehead
  const roomLimit = SAFE.bottom - 24 - MIN_WORDS_ROOM - (face.cy + face.h / 2);
  return Math.max(0, r(Math.min(wanted, roomLimit)));
}

/**
 * The line laid out from `top`, centred. Accent words: on a yellow slab (blast) or in yellow (depth). Every word
 * has a black edge and a hard shadow, so it reads on any background. Returns { svg, height, width, overflow, size }.
 */
export function wordsBlock(words, { top, maxWidth, maxHeight, slab }) {
  const fit = fitWords(words, maxWidth - (slab ? 34 : 0), maxHeight);
  const accents = new Set(words.filter((x) => x.accent).map((x) => x.w));
  const { size } = fit;
  const space = measure(' ', size, WEIGHT);
  const padX = slab ? r(size * 0.16) : 0;
  const stroke = r(size * 0.09);
  const parts = [];
  let width = 0;
  fit.lines.forEach((line, i) => {
    const ws = line.split(' ');
    const widths = ws.map((w) => measure(w, size, WEIGHT));
    const total = widths.reduce((s, w) => s + w, 0) + space * (ws.length - 1) + ws.filter((w) => accents.has(w)).length * padX * 2;
    width = Math.max(width, total);
    const y = top + size * 0.86 + i * size * LINE_HEIGHT;
    let x = (W - total) / 2;
    ws.forEach((w, k) => {
      const accent = accents.has(w);
      if (accent && slab) {
        const bx = x;
        const bw = widths[k] + padX * 2;
        const by = y - size * 0.9;
        const bh = size * 1.08;
        parts.push(`<g transform="rotate(-3 ${r(bx + bw / 2)} ${r(by + bh / 2)})"><rect x="${r(bx)}" y="${r(by)}" width="${r(bw)}" height="${r(bh)}" rx="${r(size * 0.14)}" fill="${ACCENT}" stroke="#000" stroke-width="7" filter="url(#hard)"/>`
          + `<text x="${r(bx + padX)}" y="${r(y)}" font-family="${FONT}" font-size="${size}" font-weight="${WEIGHT}" fill="${INK}">${esc(w)}</text></g>`);
        x += bw + space;
      } else {
        parts.push(`<text x="${r(x)}" y="${r(y)}" font-family="${FONT}" font-size="${size}" font-weight="${WEIGHT}" fill="${accent ? ACCENT : '#FFFFFF'}" stroke="#000" stroke-width="${stroke}" stroke-linejoin="round" paint-order="stroke" filter="url(#hard)">${esc(w)}</text>`);
        x += widths[k] + space;
      }
    });
  });
  const height = r(size * LINE_HEIGHT * (fit.lines.length - 1) + size * 1.12);
  return { svg: parts.join(''), height, width: r(width), overflow: fit.overflow, size };
}

// A comic burst with the badge text (blast), or a red pill (depth). Returns { svg, w, h }.
function badgeShape(tag, { x, y, burst }) {
  const size = 64;
  const tw = measure(tag, size, WEIGHT);
  if (!burst) {
    const w = r(tw + size * 1.1);
    const h = r(size * 1.5);
    return { w, h, svg: `<g transform="rotate(-4 ${r(x + w / 2)} ${r(y + h / 2)})"><rect x="${r(x)}" y="${r(y)}" width="${w}" height="${h}" rx="${r(h / 2)}" fill="${RED}" stroke="#FFFFFF" stroke-width="6" filter="url(#hard)"/>`
      + `<text x="${r(x + w / 2)}" y="${r(y + size * 1.08)}" text-anchor="middle" font-family="${FONT}" font-size="${size}" font-weight="${WEIGHT}" fill="#FFFFFF">${esc(tag)}</text></g>` };
  }
  const rx = tw / 2 + size * 0.95;
  const ry = size * 1.35;
  const cx = x + rx;
  const cy = y + ry;
  const spikes = 16;
  const pts = Array.from({ length: spikes * 2 }, (_, i) => {
    const a = (Math.PI * i) / spikes;
    const k = i % 2 ? 0.8 : 1;
    return `${r(cx + Math.cos(a) * rx * k)},${r(cy + Math.sin(a) * ry * k)}`;
  }).join(' ');
  return { w: r(rx * 2), h: r(ry * 2), svg: `<g transform="rotate(-8 ${r(cx)} ${r(cy)})"><polygon points="${pts}" fill="${RED}" stroke="#FFFFFF" stroke-width="7" stroke-linejoin="round" filter="url(#hard)"/>`
    + `<text x="${r(cx)}" y="${r(cy + size * 0.36)}" text-anchor="middle" font-family="${FONT}" font-size="${size}" font-weight="${WEIGHT}" fill="#FFFFFF">${esc(tag)}</text></g>` };
}

// A hand-drawn style arrow (white edge, red body) from `a` to `b`, bending sideways.
function arrowSvg(a, b) {
  const c = { x: a.x + (b.x - a.x) * 0.15, y: b.y + (a.y - b.y) * 0.15 };
  const dx = b.x - c.x;
  const dy = b.y - c.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const head = 46;
  const base = { x: b.x - ux * head, y: b.y - uy * head };
  const n = { x: -uy * head * 0.62, y: ux * head * 0.62 };
  const tri = `${r(b.x)},${r(b.y)} ${r(base.x + n.x)},${r(base.y + n.y)} ${r(base.x - n.x)},${r(base.y - n.y)}`;
  const d = `M${r(a.x)} ${r(a.y)} Q${r(c.x)} ${r(c.y)} ${r(base.x)} ${r(base.y)}`;
  return `<path d="${d}" fill="none" stroke="#FFFFFF" stroke-width="30" stroke-linecap="round"/><polygon points="${tri}" fill="#FFFFFF" stroke="#FFFFFF" stroke-width="16" stroke-linejoin="round"/>`
    + `<path d="${d}" fill="none" stroke="${RED}" stroke-width="17" stroke-linecap="round"/><polygon points="${tri}" fill="${RED}"/>`;
}

// A hand-drawn style red ring around the prop ("look here"), white-edged.
function ringSvg({ x, y, size }) {
  const cx = x + size / 2;
  const cy = y + size / 2;
  // Inside the frame: a ring cut by the edge reads as a mistake.
  const rx = Math.min(size * 0.66, cx - 14, W - 14 - cx);
  const ry = Math.min(size * 0.6, rx);
  const ring = (stroke, width) => `<ellipse cx="${r(cx)}" cy="${r(cy)}" rx="${r(rx)}" ry="${r(ry)}" fill="none" stroke="${stroke}" stroke-width="${width}" transform="rotate(-12 ${r(cx)} ${r(cy)})"/>`;
  return ring('#FFFFFF', 28) + ring(RED, 15);
}

const DEFS = '<filter id="hard" x="-20%" y="-20%" width="140%" height="160%"><feDropShadow dx="0" dy="9" stdDeviation="0" flood-color="#000" flood-opacity="0.65"/></filter>'
  + '<filter id="lift" x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx="0" dy="22" stdDeviation="22" flood-color="#000" flood-opacity="0.55"/></filter>';

function background(look, theme, { cx, cy, fh }) {
  const base = `<radialGradient id="bgr" cx="${(cx / W).toFixed(3)}" cy="${(cy / H).toFixed(3)}" r="0.9"><stop offset="0" stop-color="${theme.inner}"/><stop offset="1" stop-color="${theme.outer}"/></radialGradient>`
    + `<radialGradient id="glow" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${theme.glow}" stop-opacity="${look === 'depth' ? 0.7 : 0.6}"/><stop offset="1" stop-color="${theme.glow}" stop-opacity="0"/></radialGradient>`
    + '<radialGradient id="vig" cx="0.5" cy="0.45" r="0.78"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.62"/></radialGradient>';
  let rays = '';
  if (look === 'blast') {
    const n = 16;
    const R = 2600;
    rays = Array.from({ length: n }, (_, i) => {
      if (i % 2) return '';
      const a0 = (2 * Math.PI * i) / n;
      const a1 = (2 * Math.PI * (i + 1)) / n;
      return `<path d="M${r(cx)} ${r(cy)} L${r(cx + Math.cos(a0) * R)} ${r(cy + Math.sin(a0) * R)} L${r(cx + Math.cos(a1) * R)} ${r(cy + Math.sin(a1) * R)} Z" fill="${theme.glow}" fill-opacity="0.24"/>`;
    }).join('');
  }
  return { defs: base, svg: `<rect width="${W}" height="${H}" fill="url(#bgr)"/>${rays}<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(fh * (look === 'depth' ? 1.55 : 1.3))}" fill="url(#glow)"/>` };
}

// The accent word (or the longest word) huge, behind his head: decoration, as the whole line is under his chin.
const giantBaseline = ({ forehead, fh }) => forehead + fh * 0.2;

function giantWord(words, { forehead, fh }) {
  // Only real letters can be the big word ("*?*" as the accent would draw nothing): else the longest such word.
  const bare = words.map((x) => ({ ...x, w: x.w.replace(/[?!.,]+$/, '') })).filter((x) => /\p{L}|\p{N}/u.test(x.w));
  const pick = bare.find((x) => x.accent) ?? [...bare].sort((a, b) => b.w.length - a.w.length)[0];
  if (!pick) return '';
  const word = pick.w.toUpperCase();
  const size = Math.max(200, Math.min(520, Math.floor(((W - 70) / measure(word, 100, 900)) * 100)));
  const y = giantBaseline({ forehead, fh });
  // His head at the top of the frame leaves no room above it: a word mostly cut by the top edge reads as a mistake.
  if (y - size * 0.72 < -size * 0.2) return '';
  return `<defs><linearGradient id="gw" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFE45C"/><stop offset="1" stop-color="#FF9F1A"/></linearGradient></defs>`
    + `<text x="${W / 2}" y="${r(y)}" text-anchor="middle" font-family="${FONT}" font-size="${size}" font-weight="900" fill="url(#gw)" stroke="#000" stroke-width="${r(size * 0.04)}" paint-order="stroke" letter-spacing="-4">${esc(word)}</text>`;
}

/**
 * One exciting cover. still = { file, width, height, face: { cx, cy, h }, topTouch? } (a W×H frame of the take),
 * cutout = { file, outline } (RGBA PNGs from look/thumb_cutout.py), line = "ChatGPT *bhool* gaya?", look = blast |
 * depth, badge = a short tag ("1 FIX"), prop = chat | card | paper | ''. Returns { svg, issues, shift }.
 */
export function excitingThumbnailSvg({ still, cutout, line, look = 'blast', badge = '', prop = '' }) {
  if (!EXCITING_LOOKS.includes(look)) throw new Error(`Unknown look "${look}"`);
  const words = parseLine(line);
  if (!words.length) throw new Error('The cover needs a line of text');
  if (!cutout?.file || !cutout?.outline) throw new Error(`The ${look} look needs the cut-out (look/thumb_cutout.py)`);
  if (still.width !== W || still.height !== H) throw new Error(`The ${look} look needs a ${W}×${H} frame (got ${still.width}×${still.height})`);
  const theme = THEMES[prop] ?? THEMES.plain;
  const issues = [];
  const dy = personShift({ face: still.face, topTouch: Boolean(still.topTouch) });
  const cx = still.face.cx;
  const cy = still.face.cy + dy;
  const fh = still.face.h;
  const forehead = cy - fh / 2;
  const chin = cy + fh / 2;
  if (fh < 330) issues.push('his face is small in this frame: pick one where he sits closer');
  if (still.topTouch && still.face.cy - fh * 0.75 < HAIR_TOP_MIN) issues.push('his hair touches the top of the take, so he cannot move down: the grid crop may cut his hair');

  // Words under his chin, as large as the room above the safe area's bottom allows.
  const room = SAFE.bottom - (chin + 24);
  const maxWidth = W - 2 * SAFE.side;
  const slab = look === 'blast';
  const probe = wordsBlock(words, { top: 0, maxWidth, maxHeight: room, slab });
  const top = Math.max(chin + 24, SAFE.bottom - probe.height);
  const t = wordsBlock(words, { top, maxWidth, maxHeight: room, slab });
  if (t.overflow) issues.push('line too long for the space under his face');
  if (room < MIN_WORDS_ROOM) issues.push('little room under his chin: the words are small');

  // Prop beside his face, on the side with more room (never over his face).
  const side = cx < W / 2 ? 'right' : 'left';
  const halfW = fh * 0.42;
  const besideW = side === 'right' ? W - SAFE.side - (cx + halfW + 16) : cx - halfW - 16 - SAFE.side;
  // depth: the prop stays under the big word behind his head, so the word keeps its letters.
  const propTop = look === 'depth' ? Math.max(SAFE.top + 10, giantBaseline({ forehead, fh }) + 30) : SAFE.top + 10;
  const size = Math.max(0, Math.min(PROP_MAX, besideW, top - 40 - propTop));
  const px = side === 'right' ? W - SAFE.side - size : SAFE.side;
  const py = Math.max(propTop, Math.min(cy - size * 0.55, top - 40 - size));
  const useProp = prop && size >= 180;
  if (prop && !useProp) issues.push('no room beside his face for the prop: left out');

  const bg = background(look, theme, { cx, cy, fh });
  const person = personSvg({ cutout, dy, chin: still.face.cy + fh / 2, fh, lift: true });
  const propPart = useProp ? `<g transform="rotate(${side === 'right' ? 7 : -7} ${r(px + size / 2)} ${r(py + size / 2)})">${propSvg(prop, { x: px, y: py, size })}</g>` : '';
  const behind = look === 'depth' ? giantWord(words, { forehead, fh }) : '';
  if (look === 'depth' && !behind) issues.push('no big word behind him (no room above his head, or no word with letters)');
  const from = { x: side === 'right' ? W / 2 + t.width * 0.25 : W / 2 - t.width * 0.25, y: top - 18 };
  const to = { x: px + size / 2, y: py + size + 22 };
  const pointer = look === 'blast' && useProp
    ? ringSvg({ x: px, y: py, size }) + (Math.hypot(to.x - from.x, to.y - from.y) > 230 ? arrowSvg(from, to) : '')
    : '';

  // Badge: the first spot clear of his face, the prop and the words.
  const tag = String(badge || '').trim().slice(0, 14);
  let badgePart = '';
  if (tag) {
    const probeBadge = badgeShape(tag, { x: 0, y: 0, burst: slab });
    const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const avoid = [
      { x: cx - halfW, y: forehead - fh * 0.3, w: halfW * 2, h: chin - forehead + fh * 0.3 },
      // The prop is drawn tilted, with a shadow: its corners reach past its box.
      ...(useProp ? [{ x: px - size * 0.12, y: py - size * 0.12, w: size * 1.24, h: size * 1.24 }] : []),
      { x: SAFE.side, y: top - 10, w: W - 2 * SAFE.side, h: t.height + 10 },
    ];
    const other = side === 'right' ? SAFE.side : W - SAFE.side - probeBadge.w;
    const spots = [
      { x: other, y: top - probeBadge.h - 20 }, { x: other, y: cy - probeBadge.h / 2 }, { x: other, y: SAFE.top + 10 },
      { x: (W - probeBadge.w) / 2, y: SAFE.top + 10 }, { x: px + (size - probeBadge.w) / 2, y: py - size * 0.12 - probeBadge.h - 12 },
    ].map((s) => ({ ...s, w: probeBadge.w, h: probeBadge.h }));
    const inside = (s) => s.x >= 20 && s.x + s.w <= W - 20 && s.y >= 250 && s.y + s.h <= SAFE.bottom;
    // A free spot; else one that touches the words or the picture but never his face; else no badge at all.
    const spot = spots.find((s) => inside(s) && !avoid.some((b) => hit(s, b)));
    const near = spot ?? spots.find((s) => inside(s) && !hit(s, avoid[0]));
    if (!spot && near) issues.push('the badge touches the words or the picture');
    if (!near) issues.push('no room for the badge away from his face: left out');
    badgePart = near ? badgeShape(tag, { ...near, burst: slab }).svg : '';
  }

  const shade = `<defs><linearGradient id="sh" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#000" stop-opacity="0.85"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient></defs><rect x="0" y="${r(top - 260)}" width="${W}" height="${r(H - top + 260)}" fill="url(#sh)"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${DEFS}${bg.defs}</defs>${bg.svg}${behind}`
    + `<rect width="${W}" height="${H}" fill="url(#vig)"/>${person}${propPart}${shade}${pointer}${t.svg}${badgePart}</svg>`;
  return { svg, issues, shift: dy };
}
