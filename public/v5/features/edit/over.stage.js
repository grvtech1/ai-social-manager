// The live picture of a file over his words: one canvas over the player, under the captions, drawn from a muted copy of the
// clip or from the picture itself, in step with the player. The files that stand next are held ready, so nothing is asked of
// the app while it plays. Browser only; which file, which second and where it goes: over.stage.model.js.
//   createOverStage({ box(), video(), onRead(id, { seconds, iw, ih }), onReady(), onTrouble(id), signal }) -> { show(plan), paint(), ready(key) }
// plan: { list (shownOver), lay (GET .../editor/over), outputAt(take time) }. box: the player; video: his recording in it.
import { pictureOf } from './over.model.js';
import { clipTime, grownAt, H, himBelow, nearest, pictureIn, slideIn, standingAt, W } from './over.stage.model.js';
import { BAR, boxAbove, EDGE, fillAbove, fillOf, MIRROR_SIDE, PAPER, PRINT_FOCUS, printOf, seamFor, SOFT_SIDE, TURN, WASH } from './over.shape.js';

const SCALE = 0.5; // the canvas is half the size of the video
const DRIFT = 0.12; // s: a clip that is further off than this is put right while it plays
const STILL = 1 / 60;
const BROKE_OFF = 2; // MediaError: the network, not the clip

export function createOverStage({ box, video, onRead = () => {}, onReady = () => {}, onTrouble = () => {}, signal, win = globalThis }) {
  const doc = win.document;
  const held = new Map(); // key -> { el, moving (it is a <video>), item, bad }
  let plan = null;
  let canvas = null;
  let soft = null;
  let mean = null; // the colours of the file above him, for the rows of the caption
  let shown = null; // the key of the file on the canvas

  const listen = (el, type, fn) => el.addEventListener(type, fn, { signal });

  function hold(one) {
    if (held.get(one.key)?.item.url === one.item.url) return;
    drop(one.key);
    take(one, one.item.url, one.item.moving);
  }
  /** `said`: what the panel is told about a clip once this picture of it can be seen ('': it plays). */
  function take(one, url, moving, said = '') {
    const el = doc.createElement(moving ? 'video' : 'img');
    const file = { el, moving, item: one.item, bad: false };
    held.set(one.key, file);
    if (moving) Object.assign(el, { muted: true, playsInline: true, preload: 'auto' });
    const here = () => { paint(); onReady(); if (one.item.moving) onTrouble(one.item.id, said); };
    listen(el, moving ? 'loadeddata' : 'load', here);
    listen(el, 'error', () => {
      if (held.get(one.key) !== file) return;
      // a clip that does not play is shown as one still of it, and the panel says so. A missing file and a clip this browser cannot
      // play fail in the same way: only when the still comes, the clip itself is there.
      if (moving) take(one, pictureOf(one.item, one.start), false, el.error?.code === BROKE_OFF ? 'unread' : 'still');
      else { file.bad = true; if (one.item.moving) onTrouble(one.item.id, 'unread'); }
      paint();
    });
    if (moving) {
      listen(el, 'loadedmetadata', () => { el.currentTime = one.start; onRead(one.item.id, { seconds: Number.isFinite(el.duration) ? el.duration : null, iw: el.videoWidth, ih: el.videoHeight }); });
      listen(el, 'seeked', here);
    } else listen(el, 'load', () => onRead(one.item.id, { iw: el.naturalWidth, ih: el.naturalHeight }));
    el.src = url;
  }
  function drop(key) {
    const file = held.get(key);
    if (!file) return;
    held.delete(key);
    if (file.moving) { file.el.pause(); file.el.removeAttribute('src'); file.el.load(); }
  }

  function mount() {
    const place = box();
    if (!place) return null;
    if (canvas?.parentNode === place) return canvas;
    canvas?.remove();
    canvas = Object.assign(doc.createElement('canvas'), { width: W * SCALE, height: H * SCALE, className: 'ov-canvas', hidden: true });
    canvas.setAttribute('aria-hidden', 'true');
    const captions = place.querySelector('#e-cap');
    if (captions) captions.before(canvas); else place.append(canvas);
    return canvas;
  }

  const hide = () => { if (canvas) canvas.hidden = true; shown = null; };
  const ready = ({ el, moving }) => (moving ? el.readyState >= 2 && !el.seeking && el.videoWidth > 0 : el.complete && el.naturalWidth > 0);

  /** The clip stands on the second the video shows, and runs with it while he plays. */
  function inStep(el, want, playing) {
    const off = Math.abs(el.currentTime - want);
    if (!el.seeking && off > (playing ? DRIFT : STILL)) el.currentTime = want;
    if (playing && want < el.duration - DRIFT) { if (el.paused) el.play().catch(() => {}); } else if (!el.paused) el.pause();
  }

  /** `box`: where a file that is shown whole stands in `to`. */
  function filled(ctx, el, size, to, grown, fill, box = to) {
    const read = (p) => [el, p.sx, p.sy, p.sw, p.sh, p.x, p.y, p.w, p.h];
    if (fill.fit) { // whole, over a wash of its own colours (over-piece.js overWash)
      soft ??= doc.createElement('canvas');
      Object.assign(soft, { width: WASH.w, height: Math.round((WASH.w * to.h) / to.w) });
      const small = { x: 0, y: 0, w: soft.width, h: soft.height };
      const wash = soft.getContext('2d');
      wash.imageSmoothingQuality = 'high';
      wash.drawImage(...read(pictureIn(size, small, { fit: false, focus: 0.5 })));
      ctx.drawImage(soft, to.x, to.y, to.w, to.h);
      ctx.fillStyle = `rgba(0, 0, 0, ${WASH.dark})`;
      ctx.fillRect(to.x, to.y, to.w, to.h);
    }
    ctx.drawImage(...read(pictureIn(size, fill.fit ? box : to, fill, grown)));
  }

  /** Him under a file, from row `top` on: mirrored where his picture ends, over his head or, when he stands smaller, at his sides (MIRROR_SIDE). */
  function below(ctx, main, shift, at, e, top) {
    if (!main.videoWidth) return;
    const { sx, sy, sw, sh, x, y, w, h } = himBelow({ vw: main.videoWidth, vh: main.videoHeight }, { shift }, at, e);
    const him = (dx, dy, across, down) => {
      ctx.save();
      ctx.translate(dx, dy);
      ctx.scale(across, down);
      ctx.drawImage(main.element ?? main, sx, sy, sw, sh, 0, 0, w, h);
      ctx.restore();
    };
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top, W, H - top);
    ctx.clip();
    if (x > 0) {
      if (x >= SOFT_SIDE) ctx.filter = `blur(${14 * SCALE}px)`; // over-piece.js smaller
      if (x <= MIRROR_SIDE) {
        him(x, y, -1, 1);
        him(W + w - x, y, -1, 1);
      } else for (const [from, left] of [[sx, -48], [sx + sw - 1, x + w - 48]]) ctx.drawImage(main.element ?? main, from, sy, 1, sh, left, y, x + 96, h); // 48 more at both ends: the blur has no edge in the side
      ctx.filter = 'none';
    }
    if (y > top) him(x, y, 1, -1);
    him(x, y, 1, 1);
    ctx.restore();
  }

  /** The file above him with the rows of the caption under it (over-piece.js): `e`, how far it has come in. */
  function above(ctx, main, at, e, draws) {
    mean ??= Object.assign(doc.createElement('canvas'), { width: BAR.w, height: BAR.h });
    draws(); // where it will stand: the colours of the caption's rows are read from it
    const small = mean.getContext('2d');
    small.imageSmoothingQuality = 'high';
    small.drawImage(canvas, 0, 0, W * SCALE, at.up * SCALE, 0, 0, BAR.w, BAR.h);
    below(ctx, main, plan.lay.half.shift ?? 0, at, e, at.seam * e);
    ctx.save();
    ctx.translate(0, at.seam * (e - 1));
    if (e < 1) draws();
    const rows = at.seam - at.up;
    ctx.drawImage(mean, 0, at.up, W, rows);
    ctx.fillStyle = `rgba(0, 0, 0, ${BAR.dark})`;
    ctx.fillRect(0, at.up, W, rows);
    ctx.fillStyle = 'rgba(255, 255, 255, .22)';
    ctx.fillRect(0, at.seam - 6, W, 6);
    ctx.restore();
  }

  function hung(ctx, el, size, zone, grown, whole) {
    const { hole, x, y } = printOf(zone, size, whole);
    const [w, h] = [hole.w + 2 * EDGE, hole.h + 2 * EDGE];
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((TURN * Math.PI) / 180);
    ctx.fillStyle = PAPER;
    for (const [down, blur, dark] of [[20, 22, 0.42], [4, 5, 0.3]]) { // over-piece.js printPaperSvg; a canvas counts its shadow in its own px
      Object.assign(ctx, { shadowColor: `rgba(28, 20, 12, ${dark})`, shadowBlur: 2 * blur * SCALE, shadowOffsetY: down * SCALE });
      ctx.fillRect(-w / 2, -h / 2, w, h);
    }
    ctx.shadowColor = 'transparent';
    const p = pictureIn(size, { x: -hole.w / 2, y: -hole.h / 2, w: hole.w, h: hole.h }, { fit: false, focus: PRINT_FOCUS }, grown);
    ctx.drawImage(el, p.sx, p.sy, p.sw, p.sh, p.x, p.y, p.w, p.h);
    Object.assign(ctx, { strokeStyle: PAPER, lineWidth: 4 }); // a turned picture has steps at its edge: the paper lies over them
    ctx.strokeRect(-hole.w / 2, -hole.h / 2, hole.w, hole.h);
    ctx.restore();
    return { x: x - hole.w / 2 + 14, y: y + hole.h / 2 - 74 };
  }

  function labelled(ctx, { x, y }, text, ink) { // split.js labelTagPng
    const w = Math.round(text.length * 17 + 64);
    Object.assign(ctx, { fillStyle: ink, globalAlpha: 0.72 });
    ctx.beginPath();
    ctx.roundRect(x, y, w, 60, 30);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#fff';
    ctx.font = '700 28px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(text, x + w / 2, y + 40);
  }

  function draw(one, { el, moving }, main, t) {
    const { lay } = plan;
    const ctx = canvas.getContext('2d');
    const size = moving ? { iw: el.videoWidth, ih: el.videoHeight } : { iw: el.naturalWidth, ih: el.naturalHeight };
    const grown = one.item.moving ? null : grownAt(one, t);
    const whole = one.item.ai;
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, W, H);
    let corner = lay.corner;
    if (one.place === 'print') corner = hung(ctx, el, size, lay.zone, grown, whole);
    else if (one.place === 'above') {
      const at = seamFor(lay.half, size);
      const up = { x: 0, y: 0, w: W, h: at.up };
      const fill = fillAbove(size, up, { whole, moving: one.item.moving, seconds: one.of, at: one.skip + t - one.from });
      const e = at.scale < 1 ? 1 : slideIn(one, plan.list, t, plan.end);
      above(ctx, main, at, e, () => filled(ctx, el, size, up, fill.glide ? null : grown, fill, boxAbove(size, at.up)));
      corner = { x: lay.half.x, y: lay.half.top + 32 + at.seam * (e - 1) };
    } else {
      const all = { x: 0, y: 0, w: W, h: H };
      filled(ctx, el, size, all, grown, fillOf(size, all, whole));
    }
    if (one.item.label) labelled(ctx, corner, one.item.label, lay.ink);
  }

  /** What stands at the second the player is at: called with every frame of it, and when a file is ready. */
  function paint() {
    const main = video();
    if (!plan || !main || signal.aborted || !mount()) { hide(); return; }
    const t = plan.outputAt(main.currentTime);
    const near = nearest(plan.list, t);
    for (const key of [...held.keys()]) if (!near.some((x) => x.key === key)) drop(key);
    for (const one of near) hold(one);
    const one = standingAt(plan.list, t);
    for (const [key, file] of held) if (file.moving && key !== one?.key && !file.el.paused) file.el.pause();
    const file = one && held.get(one.key);
    if (!file || file.bad) { hide(); return; }
    if (file.moving && file.el.readyState >= 1) inStep(file.el, clipTime(one, t, file.el.duration), !main.paused && !main.seeking);
    // on its way to another second, the picture that is there stays; one that was never here lets him be seen
    if (!ready(file)) { if (shown !== one.key) hide(); return; }
    draw(one, file, main, t);
    canvas.hidden = false;
    shown = one.key;
  }

  signal.addEventListener('abort', () => { for (const key of [...held.keys()]) drop(key); canvas?.remove(); }, { once: true });

  return Object.freeze({
    show(next) { plan = next; paint(); },
    paint,
    /** Whether the file of this key can be drawn at once (or never can, so nothing waits for it). */
    ready: (key) => { const file = held.get(key); return Boolean(file) && (file.bad || ready(file)); },
  });
}
