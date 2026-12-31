// Parts of a moving look -> events of the caption file the video is burned with (ASS, drawn by libass in the pass the captions always had). Pure;
// how a time is written and how a word is made safe come from the caller (src/media/captions.js).

const one = (v) => Math.round(v * 10) / 10;
const bgr = (hex) => `&H${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}&`.toUpperCase();
const clear = (alpha) => `&H${Math.round((1 - alpha) * 255).toString(16).padStart(2, '0')}&`.toUpperCase();

/** The style every part of a moving look is written in: each event sets its own size, edge and colour. */
export const FX_STYLE = 'Style: Fx,Inter ExtraBold,76,&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1';

const OPS = Object.freeze({ M: 'm', L: 'l', C: 'b' });
const drawing = (d) => d.map(([op, ...v]) => `${OPS[op]} ${v.join(' ')}`).join(' ');

const at = (part, x, y) => (part.rise ? `\\move(${one(x)},${one(y + part.rise.dy)},${one(x)},${one(y)},0,${part.rise.ms})` : `\\pos(${one(x)},${one(y)})`);
const tilt = (part) => (part.turn ? `\\org(${part.org[0]},${part.org[1]})\\frz${part.turn}` : '');
const wipe = ({ wipe: w }) => (w ? `\\clip(${w.x0},${w.y0},${w.x0 + 2},${w.y1})\\t(0,${w.ms},\\clip(${w.x0},${w.y0},${w.x1},${w.y1}))` : '');
const scale = (peak) => `\\fscx${Math.round(peak * 100)}\\fscy${Math.round(peak * 100)}`;
/** Keys [[ms, size]]: each step eases from the one before. */
const spring = (keys) => keys ? keys.slice(1).map(([ms, size], i) => `\\t(${keys[i][0]},${ms},${scale(size)})`).join('') : '';

function pathLine(part) {
  const shade = `${part.alpha < 1 ? `\\1a${clear(part.alpha)}` : ''}${part.blur ? `\\blur${part.blur}` : ''}`;
  return `{\\an7${at(part, part.x, part.y)}${tilt(part)}\\bord0\\shad0\\c${bgr(part.fill)}${shade}${wipe(part)}\\p1}${drawing(part.d)}{\\p0}`;
}

function wordLine(part, escape) {
  const drop = (part.size * 660) / 2929; // the line box reaches this far under the base line
  const low = part.base + drop;
  // a word that springs grows round the middle of its line box, any other stands on its left end
  const place = part.spring ? `\\an5${at(part, part.x + part.w / 2 - (part.spacing ?? 0) / 2, low - part.size / 2)}` : `\\an1${at(part, part.x, low)}`;
  return `{${place}${tilt(part)}\\fs${part.size}\\fsp${part.spacing ?? 0}\\bord${part.outline}\\shad${part.shadow}\\c${bgr(part.fill)}${spring(part.spring)}}${escape(part.text)}`;
}

/** Events in the order they are drawn: by layer, then as the look made them. */
export function fxEvents(parts, { time, escape }) {
  return parts.map((part) => `Dialogue: ${part.layer},${time(part.from)},${time(part.to)},Fx,,0,0,0,,${part.kind === 'path' ? pathLine(part) : wordLine(part, escape)}`);
}
