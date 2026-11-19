// loopend.js - LOOP ENDING template (v1.3): the last beat rebuilds beat 0's scene and plays it so that the LAST frame of the reel shows beat 0's hero exactly
// as frame 0 does (loop seam: stage band <= 3.0 grey levels, loop.py / pace-check). The inner scene runs on a shifted clock: its local time reaches 0 on the
// last frame (t_inner = t - (dur - 1/fps)), so a hero that lands in a pre-roll (templates/hero3d.js) arrives during this beat and settles on frame 0's pose.
// The motion floor (page/motion.js) moves the stage by the ABSOLUTE time (sway, kit3d camera drift, parallax, float, glint band, bloom) and pushes in over each
// beat. Over the last 0.6 s this template eases those to their frame-0 values (t = 0, beat time 0), so the seam is not left to the floor; everywhere else the
// floor owns them. cam() is the page's own (page/motion.js, exported since v1.3b); the FLOOR_* mirrors below copy the rest of page/motion.js (classify, constants):
// test/templates-v13.test.mjs fails if the page formulas change.
// use-template.mjs writes the import below with beat 0's scene file. Give this beat THE SAME THEME as beat 0 (paper or dark), and params.loop = beat 0's params
// (with hero3d, beat 0 must set params.hero: the headline fallback would read THIS beat's headline and draw another word).
// Headline, tracker and presenter differ at the seam by design (loop.py reports them as "full", not gated). No page change, not in the cache key.
// Rules: pure in t (no Date, Math.random, timers, CSS animation); the inner scene follows the same rules.
import first from './__LOOP_TO__.js';
import { gl } from 'engine/kit3d.js';
import { clamp, lerp, easeInOut, hash01 } from 'engine/util.js';
import { DEPTH, cam } from 'engine/motion.js';

const PAR_PX = 9, SWAY_X = 4, SWAY_Y = 3, PUSH = 0.012, SEAM_S = 0.6;
function floorClass(child) {                                            // page/motion.js classify()
  const c = child.className && child.className.baseVal === undefined ? String(child.className) : '';
  if (/\bhalftone\b/.test(c)) return { depth: DEPTH.far, float: 0 };
  if (/\b(stamp|chip)\b/.test(c)) return { depth: DEPTH.near, float: 1 };
  if (/\bcursor\b/.test(c)) return null;
  if (child.dataset && child.dataset.depth) return { depth: parseFloat(child.dataset.depth), float: 0 };
  return { depth: DEPTH.mid, float: 0 };
}
const wrap = (x) => ((x % 1) + 1) % 1;

export default {
  id: 'loopend', theme: 'dark',
  async build(stage, ctx) {
    const end = ctx.dur - 1 / ctx.fps;                                  // the reel's last frame (beat-local)
    const inner = await first.build(stage, { ...ctx, params: ctx.params.loop || ctx.params, beat: { ...ctx.beat, events: [] } });
    const upd = (inner && inner.update) || first.update;
    const c0 = cam(0);
    let items = null, band = null, bloom = null, bandPhase = 0;
    const findFloor = () => {                                           // the same items, in the same order, as attachFloor() found after build
      items = [];
      [...stage.children].forEach((el, i) => { const k = floorClass(el); if (k) items.push({ el, ...k, phase: hash01(i + 11) * 6.283 }); });
      const layer = stage.parentElement;
      band = layer ? layer.querySelector('.fx-glint > div') : null; bloom = layer ? layer.querySelector('.fx-bloom') : null;
      bandPhase = hash01(items.length + 3);
    };
    return {
      layers: (inner && inner.layers) || 1,
      update(t, info) {
        const w = easeInOut(clamp((t - (end - SEAM_S)) / SEAM_S));
        if (gl.floor && w > 0) seam(t, info, w);                        // no floor on this beat (motion off) or not in the seam yet: the floor as it is
        if (upd) upd(t - end, info);                                    // draws with the (eased) drift
      },
      ...(inner && inner.report ? { report: () => inner.report() } : {}),
      ...(inner && inner.dispose ? { dispose: () => inner.dispose() } : {}),
    };
    function seam(t, info, w) {
        if (!items) findFloor();
        const T = info && Number.isFinite(info.t) ? info.t : ctx.a + t, live = cam(T), u = clamp(t / Math.max(ctx.dur, 0.5));
        const fx = lerp(live.x, c0.x, w), fy = lerp(live.y, c0.y, w), push = PUSH * (1 - Math.pow(1 - u, 2)) * (1 - w);
        gl.floor = { x: fx, y: fy };                                    // the kit3d camera drift of the frame being drawn below
        stage.style.transform = `translate(${(SWAY_X * fx).toFixed(2)}px,${(SWAY_Y * fy).toFixed(2)}px) scale(${(1 + push).toFixed(4)})`;
        items.forEach((it) => {
          const bob = (tt) => (it.float ? 2.5 * Math.sin((2 * Math.PI * tt) / 2.6 + it.phase) : 0);
          const tilt = (tt) => (it.float ? 0.5 * Math.sin((2 * Math.PI * tt) / 3.4 + it.phase * 1.3) : 0);
          const par = it.depth * PAR_PX;
          it.el.style.translate = `${(par * fx).toFixed(2)}px ${(par * fy + lerp(bob(T), bob(0), w)).toFixed(2)}px`;
          const r = lerp(tilt(T), tilt(0), w); it.el.style.rotate = r ? `${r.toFixed(3)}deg` : '';
        });
        if (band) { const a = wrap(T / 1.7 + bandPhase), b0 = wrap(bandPhase); let d = b0 - a; if (d > 0.5) d -= 1; if (d < -0.5) d += 1; band.style.left = `${(-340 + wrap(a + d * w) * 1600).toFixed(1)}px`; }
        if (bloom) bloom.style.opacity = lerp(0.055 + 0.03 * Math.sin((2 * Math.PI * T) / 4.1), 0.055, w).toFixed(3);
    }
  },
};
