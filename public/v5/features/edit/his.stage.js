// Where he stands in the player: where the finished video has him. The server says it with every answer of the draft (place.rule.js hisPlace, src/media/his-place.js);
// css/effects.css moves his video there and grows it round his face, and a canvas under it holds his own wall for the rows he came down, drawn as the video draws it
// (src/media/wall-above.js). Browser only; places are rows of the finished 1080 x 1920 frame.
//   createHisStage({ box(), video(), place(), signal }) -> { draw() }: after the player was made, and after every answer of the draft
import { softAt, wallEnds, WALL_SOFTER, wallRows } from './place.rule.js';

const [W, H] = [1080, 1920];
const SCALE = 0.5; // the canvases are half the size of the video
const STOPS = 8;
/** Nothing is known of him: as he filmed himself, and a zoom grows round the middle of the picture. */
export const AS_FILMED = Object.freeze({ shift: 0, faceAt: 0.5 });

/** The middle of a picture, as it fills the frame: read from (x, y), `w` wide, shown `k` times as large. */
function filling(source) {
  const [w, h] = [source.videoWidth || source.naturalWidth || source.width, source.videoHeight || source.naturalHeight || source.height];
  const k = Math.max(W / w, H / h);
  return { el: source.element ?? source, x: (w - W / k) / 2, y: (h - H / k) / 2, w: W / k, k };
}
/** The first `count` rows of his picture, drawn from row `at` down. */
const rowsFrom = (ctx, { el, x, y, w, k }, count, at) => ctx.drawImage(el, x, y, w, count / k, 0, at, W, count);

/** -> (ctx, source, place): his wall over the rows 0 to `shift` of a drawing of the frame. The canvases are kept for the next frame. */
export function createWall(doc) {
  const [wall, small, soft] = ['wall', 'small', 'soft'].map(() => doc.createElement('canvas'));
  const sized = (el, w, h) => {
    Object.assign(el, { width: Math.max(1, Math.round(w)), height: Math.max(2, Math.round(h)) });
    return Object.assign(el.getContext('2d'), { imageSmoothingQuality: 'high' });
  };
  /** The wall as it is now, blurred by `px`, and of it as much as `step` says for each height. */
  function softer(step) {
    const part = 2 * step[0];
    sized(small, W / part, (wall.height / SCALE) / part).drawImage(wall, 0, 0, small.width, small.height);
    const ctx = sized(soft, wall.width, wall.height);
    ctx.drawImage(small, 0, 0, soft.width, soft.height);
    const up = ctx.createLinearGradient(0, soft.height, 0, 0);
    for (let i = 0; i <= STOPS; i += 1) up.addColorStop(i / STOPS, `rgba(0, 0, 0, ${softAt(step, i / STOPS)})`);
    Object.assign(ctx, { globalCompositeOperation: 'destination-in', fillStyle: up });
    ctx.fillRect(0, 0, soft.width, soft.height);
    return soft;
  }
  return (ctx, source, place) => {
    const his = filling(source);
    const { shift } = place;
    const { rows, times } = wallRows(shift, wallEnds(place));
    const on = sized(wall, W * SCALE, shift * SCALE);
    on.setTransform(wall.width / W, 0, 0, wall.height / shift, 0, 0);
    for (let k = 0; k < times; k += 1) { // from his picture upwards: mirrored, back, mirrored ...
      on.save();
      on.translate(0, shift - (k % 2 ? k + 1 : k) * rows);
      if (!(k % 2)) on.scale(1, -1);
      rowsFrom(on, his, rows, 0);
      on.restore();
    }
    for (const step of WALL_SOFTER) on.drawImage(softer(step), 0, 0, W, shift);
    ctx.drawImage(wall, 0, 0, W, shift);
  };
}

/** His picture on a canvas of the frame's shape as the finished video has it, `zoom` grown round his face. `wall`: createWall's; without it (his cut-out) nothing is above him. */
export function drawHis(ctx, source, place, { zoom = 1, wall = null } = {}) {
  const { width, height } = ctx.canvas;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  ctx.setTransform((width / W) * zoom, 0, 0, (height / H) * zoom, (width * (1 - zoom)) / 2, height * place.faceAt * (1 - zoom));
  rowsFrom(ctx, filling(source), H, place.shift);
  if (place.shift && wall) wall(ctx, source, place);
}

/** A box of his own picture, as he filmed it (px of the frame), where the finished video has it. */
export function boxInPlace({ x, y, w, h }, { shift, faceAt }, zoom = 1) {
  const face = faceAt * H;
  const [left, top, wide, high] = [W / 2 + (x - W / 2) * zoom, face + (y + shift - face) * zoom, w * zoom, h * zoom].map(Math.round);
  return { x: left, y: top, w: wide, h: high };
}

const pct = (x) => `${Math.round(x * 100000) / 1000}%`;

export function createHisStage({ box, video, place, signal }) {
  let told = null; // the two numbers as the player has them now: { b, say, still }
  let canvas = null; // there only while his picture is moved down
  let wall = null;
  let wired = null;
  let begun = false; // he played or went to a second: until then the player shows its still
  let still = null;
  const now = () => place() ?? AS_FILMED;

  /** The two numbers css/effects.css reads, held by an animation that stands still: no element of the app has a style attribute, and no script writes a style sheet. */
  function tell(b, { shift, faceAt }) {
    const say = { '--his-down': pct(shift / H), '--his-face': pct(faceAt) };
    if (told?.b === b && Object.keys(say).every((name) => told.say[name] === say[name])) return;
    told?.still.cancel();
    const still = b.animate(Object.fromEntries(Object.entries(say).map(([name, value]) => [name, [value, value]])), { duration: 1 });
    still.pause();
    told = { b, say, still };
  }

  function stillOf(url) {
    if (still?.src !== url) {
      still = Object.assign(canvas.ownerDocument.createElement('img'), { src: url });
      still.addEventListener('load', paint, { signal });
      still.addEventListener('error', () => { begun = true; paint(); }, { signal });
    }
    return still.complete && still.naturalWidth > 0 ? still : null;
  }
  function paint() {
    const v = video();
    if (!canvas || !v || signal.aborted) return;
    const seen = v.poster && !begun ? stillOf(v.poster) : v.readyState >= 2 && v.videoWidth > 0 ? v : null;
    if (seen) drawHis(canvas.getContext('2d'), seen, now(), { wall });
  }
  /** Every frame that the player shows. */
  const follow = (v) => v.requestVideoFrameCallback?.(() => { if (wired === v && !signal.aborted) { paint(); follow(v); } });
  function wire(v) {
    if (wired === v) return;
    wired = v;
    begun = false;
    for (const type of ['play', 'seeking']) v.addEventListener(type, () => { begun = true; }, { signal });
    v.addEventListener('emptied', () => { begun = false; }, { signal });
    for (const type of ['loadeddata', 'seeked', 'timeupdate']) v.addEventListener(type, paint, { signal });
    follow(v);
  }

  return Object.freeze({
    draw() {
      const [b, v, at] = [box(), video(), now()];
      if (!b || !v || !b.animate) return;
      tell(b, at);
      wire(v);
      if (!at.shift) { canvas?.remove(); canvas = null; return; }
      if (canvas?.parentNode !== b) {
        canvas = Object.assign(b.ownerDocument.createElement('canvas'), { width: W * SCALE, height: H * SCALE, className: 'his-wall' });
        canvas.setAttribute('aria-hidden', 'true');
        wall ??= createWall(b.ownerDocument);
        v.before(canvas);
      }
      paint();
    },
  });
}
