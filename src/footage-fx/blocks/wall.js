// Block: what lies on his wall. A word as ink or as cut paper letters, or a passage of a real page as a sheet held by
// two strips of tape. It is painted once on a clear canvas the size of the picture; blocks/him.js lays it on the wall
// and puts him back in front. All sizes are px of a 1080 x 1920 picture; `scale` is the canvas px to one of them.
import { printPassage } from './page.js';
import { valueNoise } from './noise.js';

const CAP = 0.727; // the height of a capital of Inter, in text sizes
const PAPER = '#F4EEDD';
const SHADOW = 'rgba(34, 24, 12, 0.34)';

/** One letter filling its box: x, y its top left, w wide and h (the height of a capital) high. */
function letter(context, { ch, x, y, w, h }, family) {
  context.font = `800 ${h / CAP}px ${family}`;
  const m = context.measureText(ch);
  const ink = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
  // a narrow letter keeps its own width; a wide one is pressed into the room the plan measured
  const squeeze = Math.min(1, (w * 0.94) / ink);
  context.save();
  context.translate(x + w / 2, y + h);
  context.scale(squeeze, 1);
  context.fillText(ch, (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2, 0);
  context.restore();
}

/**
 * The same ink with an uneven edge: every pixel is taken from a little beside itself. `dry`: how far the ink lets the
 * wall through in places (paint); `tooth`: how much lighter and darker its own surface is (cut paper).
 */
function roughen(context, { amount, dry = 0, tooth = 0, seed }) {
  const { width, height } = context.canvas;
  const image = context.getImageData(0, 0, width, height);
  const from = new Uint8ClampedArray(image.data);
  const to = image.data;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = 4 * (y * width + x);
      const dx = Math.round(amount * (valueNoise(x / 11, y / 11, seed) - 0.5) + 0.45 * amount * (valueNoise(x / 3.5, y / 3.5, seed + 1) - 0.5));
      const dy = Math.round(amount * (valueNoise(x / 11, y / 11, seed + 2) - 0.5) + 0.45 * amount * (valueNoise(x / 3.5, y / 3.5, seed + 3) - 0.5));
      const source = 4 * (Math.min(height - 1, Math.max(0, y + dy)) * width + Math.min(width - 1, Math.max(0, x + dx)));
      if (!from[source + 3]) { to[at + 3] = 0; continue; }
      const surface = 1 - tooth * (valueNoise(x / 2.5, y / 2.5, seed + 6) - 0.5);
      for (let c = 0; c < 3; c += 1) to[at + c] = from[source + c] * surface;
      to[at + 3] = from[source + 3] * (1 - dry * valueNoise(x / 5, y / 4, seed + 4) * valueNoise(x / 70, y / 9, seed + 5));
    }
  }
  context.putImageData(image, 0, 0);
}

/** The frame on the canvas that holds these boxes, with room round them. */
function around(boxes, scale, context, room) {
  const x = Math.max(0, Math.floor((Math.min(...boxes.map((b) => b.x)) - room) * scale));
  const y = Math.max(0, Math.floor((Math.min(...boxes.map((b) => b.y)) - room) * scale));
  const w = Math.min(context.canvas.width, Math.ceil((Math.max(...boxes.map((b) => b.x + b.w)) + room) * scale)) - x;
  const h = Math.min(context.canvas.height, Math.ceil((Math.max(...boxes.map((b) => b.y + b.h)) + room) * scale)) - y;
  return { x, y, w, h };
}

/** Each word on its own piece of canvas, so that the roughness of one never reaches into the other. */
function paintWords(context, { letters, colour, feel, seed }, { canvas, family, scale }) {
  for (const word of [0, 1]) {
    const mine = letters.filter((l) => l.word === word);
    if (!mine.length) continue;
    const box = around(mine, scale, context, 40);
    const own = canvas(box.w, box.h);
    own.setTransform(scale, 0, 0, scale, -box.x, -box.y);
    Object.assign(own, { fillStyle: colour, textAlign: 'center', textBaseline: 'alphabetic' });
    mine.forEach((l, i) => {
      own.save();
      if (feel === 'paper') { // cut letters, each stuck on a little askew
        const lean = (valueNoise(i * 7.3, word, seed) - 0.5) * 0.09;
        own.translate(l.x + l.w / 2, l.y + l.h / 2);
        own.rotate(lean);
        own.translate(-l.x - l.w / 2, -l.y - l.h / 2);
      }
      letter(own, l, family);
      own.restore();
    });
    own.setTransform(1, 0, 0, 1, 0, 0);
    roughen(own, feel === 'paper' ? { amount: 2.5 * scale, tooth: 0.11, seed: seed + word } : { amount: 7 * scale, dry: 0.3, seed: seed + word });
    context.save();
    if (feel === 'paper') Object.assign(context, { shadowColor: SHADOW, shadowBlur: 10 * scale, shadowOffsetX: 6 * scale, shadowOffsetY: 8 * scale });
    context.drawImage(own.canvas, box.x, box.y);
    context.restore();
  }
}

/** A slip with edges that are not quite straight. */
function slip(context, { x, y, w, h }, seed) {
  const sides = [[x, y, x + w, y], [x + w, y, x + w, y + h], [x + w, y + h, x, y + h], [x, y + h, x, y]];
  context.beginPath();
  context.moveTo(x, y);
  sides.forEach(([ax, ay, bx, by], side) => {
    for (let i = 1; i <= 24; i += 1) {
      const off = i === 24 ? 0 : 4 * (valueNoise(i * 0.9, side * 5, seed) - 0.5);
      context.lineTo(ax + ((bx - ax) * i) / 24 + (side % 2 ? off : 0), ay + ((by - ay) * i) / 24 + (side % 2 ? 0 : off));
    }
  });
  context.closePath();
}

function tape(context, x, y, lean) {
  context.save();
  context.translate(x, y);
  context.rotate(lean);
  Object.assign(context, { fillStyle: 'rgba(196, 176, 134, 0.76)', shadowColor: 'rgba(34, 24, 12, 0.22)', shadowBlur: 4, shadowOffsetY: 2 });
  context.fillRect(-74, -26, 148, 52);
  context.shadowColor = 'transparent';
  context.fillStyle = 'rgba(255, 250, 232, 0.25)';
  context.fillRect(-74, -18, 148, 9);
  context.restore();
}

function paintSheet(context, { sheet, scale: k, printed, passage, turn, seed }, { canvas, source, scale }) {
  const passageSheet = printPassage(source, { ...printed, passage }, { canvas, detail: k * scale }).sheet.canvas;
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.translate(sheet.x + sheet.w / 2, sheet.y);
  context.rotate(turn);
  context.translate(-sheet.x - sheet.w / 2, -sheet.y);
  context.save();
  Object.assign(context, { fillStyle: PAPER, shadowColor: SHADOW, shadowBlur: 26 * scale, shadowOffsetX: 9 * scale, shadowOffsetY: 13 * scale });
  slip(context, sheet, seed);
  context.fill();
  context.restore();
  // the passage is ink on this paper: its white is the paper's own colour
  context.globalCompositeOperation = 'multiply';
  context.drawImage(passageSheet, sheet.x, sheet.y, printed.sheet.w * k, printed.sheet.h * k);
  context.globalCompositeOperation = 'source-atop';
  for (let i = 0; i < 2600; i += 1) { // the tooth of the paper
    const [x, y] = [sheet.x + sheet.w * valueNoise(i * 1.7, 3, seed), sheet.y + sheet.h * valueNoise(5, i * 2.3, seed)];
    context.fillStyle = i % 2 ? 'rgba(120, 100, 70, 0.10)' : 'rgba(255, 255, 255, 0.16)';
    context.fillRect(x, y, 2.4, 2.4);
  }
  context.globalCompositeOperation = 'source-over';
  tape(context, sheet.x + 34, sheet.y + 8, -0.62);
  tape(context, sheet.x + sheet.w - 34, sheet.y + 8, 0.58);
}

/**
 * scene.behind painted on a clear canvas of width x height. canvas(w, h): a new 2D context; family: the lettering of a
 * word; source: the page picture of a sheet, as a canvas can draw it.
 */
export function paintWall(behind, { canvas, family, source, width, height }) {
  const context = canvas(width, height);
  const scale = width / 1080;
  if (behind.kind === 'sheet') paintSheet(context, behind, { canvas, source, scale });
  else paintWords(context, behind, { canvas, family, scale });
  return context.canvas;
}
