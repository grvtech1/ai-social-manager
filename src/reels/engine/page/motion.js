// motion.js - the MOTION FLOOR. Every beat gets, with no work from the scene author (unless the spec switches a part off):
//   drift     slow camera sway + push-in on the whole stage, and a few degrees of orbit on every 3D insert (kit3d render)
//   parallax  stage elements sit on depth layers: shadows far, cards/canvases mid, stamps + chips near; the camera offset moves them by depth
//   float     near props (stamps, chips) bob and tilt a little, each on its own phase
//   glint     a soft diagonal light sweep across the hero band every 1.7 s
//   bloom     a warm glow behind the hero that breathes
//   grain     film grain that changes 10 times a second (3 pre-drawn frames)
// All of it is a pure function of (t, beat time) written to individual CSS properties (translate / rotate), so it never fights a scene's own transform.
import { clamp, hash01, mulberry32 } from './util.js';

export const DEPTH = { far: 0.15, mid: 0.4, near: 1.0 };
const PAR_PX = 9, SWAY_X = 4, SWAY_Y = 3, PUSH = 0.012, PIVOT = '540px 780px';
export const cam = (t) => ({ x: Math.sin((2 * Math.PI * t) / 7.3 + 0.6), y: Math.sin((2 * Math.PI * t) / 9.7 + 2.1) });   // exported (v1.3b) for templates/loopend.js

const grainCache = {};
/** 3 pre-drawn noise frames per theme; frame 0 is the r9 still's grain (seed 1234) */
export function grainFrames(dark) {
  const key = dark ? 'd' : 'p';
  if (grainCache[key]) return grainCache[key];
  const c = document.createElement('canvas'); c.width = 540; c.height = 960;
  const x = c.getContext('2d');
  grainCache[key] = [1234, 1235, 1236].map((seed) => {
    const im = x.createImageData(540, 960), r = mulberry32(seed), d = im.data;
    for (let i = 0; i < d.length; i += 4) { const v = r() < 0.5 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = dark ? 255 - v : v; d[i + 3] = 60 + (r() * 60) | 0; }
    return im;
  });
  return grainCache[key];
}

function classify(child) {
  const c = child.className && child.className.baseVal === undefined ? String(child.className) : '';
  if (/\bhalftone\b/.test(c)) return { depth: DEPTH.far, float: 0 };
  if (/\b(stamp|chip)\b/.test(c)) return { depth: DEPTH.near, float: 1 };
  if (/\bcursor\b/.test(c)) return null;                       // the scene steers it to a target: leave it alone
  if (child.dataset && child.dataset.depth) return { depth: parseFloat(child.dataset.depth), float: 0 };
  return { depth: DEPTH.mid, float: 0 };
}

/** call after scene.build: classify the stage children and add the glint / bloom layers to the beat layer */
export function attachFloor(layer, stage, theme, cfg) {
  const items = [];
  [...stage.children].forEach((child, i) => {
    const k = classify(child);
    if (k) items.push({ el: child, depth: k.depth, float: k.float, phase: hash01(i + 11) * 6.283 });
  });
  const mk = (cls, css) => { const d = document.createElement('div'); d.className = cls; d.style.cssText = css; layer.appendChild(d); return d; };
  const dark = theme === 'dark';
  const glintWrap = cfg.glint ? mk('fx-glint', 'position:absolute;left:0;top:330px;width:1080px;height:880px;overflow:hidden;pointer-events:none;z-index:11;') : null;
  const band = glintWrap ? document.createElement('div') : null;
  if (band) {
    const rgb = dark ? '255,170,110' : '255,255,255', a = dark ? 0.09 : 0.16;
    band.style.cssText = `position:absolute;top:-60px;height:1000px;width:190px;transform:skewX(-18deg);background:linear-gradient(90deg,rgba(${rgb},0),rgba(${rgb},${a}) 50%,rgba(${rgb},0));`;
    glintWrap.appendChild(band);
  }
  const bloom = cfg.bloom ? mk('fx-bloom', `position:absolute;left:0;top:300px;width:1080px;height:960px;pointer-events:none;z-index:11;opacity:0;background:radial-gradient(ellipse at 50% 48%,${dark ? 'rgba(255,107,53,0.55)' : 'rgba(255,238,214,0.9)'} 0%,rgba(255,255,255,0) 62%);`) : null;
  return { items, band, bloom, stage, layer, cfg, theme, phase: hash01(items.length + 3) };
}

/** write the floor for beat time tl (seconds since the beat started) of a beat lasting dur; t = absolute time. Returns the 3D camera drift {x,y}. */
export function applyFloor(f, tl, dur, t) {
  const { cfg } = f, c = cam(t);
  const u = clamp(tl / Math.max(dur, 0.5));
  const push = cfg.drift ? PUSH * (1 - Math.pow(1 - u, 2)) : 0;
  f.stage.style.transformOrigin = PIVOT;
  f.stage.style.transform = cfg.drift ? `translate(${(SWAY_X * c.x).toFixed(2)}px,${(SWAY_Y * c.y).toFixed(2)}px) scale(${(1 + push).toFixed(4)})` : '';
  f.items.forEach((it) => {
    const par = cfg.parallax ? it.depth * PAR_PX : 0;
    const bob = cfg.float && it.float ? 2.5 * Math.sin((2 * Math.PI * t) / 2.6 + it.phase) : 0;
    const tilt = cfg.float && it.float ? 0.5 * Math.sin((2 * Math.PI * t) / 3.4 + it.phase * 1.3) : 0;
    it.el.style.translate = `${(par * c.x).toFixed(2)}px ${(par * c.y + bob).toFixed(2)}px`;
    it.el.style.rotate = tilt ? `${tilt.toFixed(3)}deg` : '';
  });
  if (f.band) { const u2 = (((t / 1.7) + f.phase) % 1 + 1) % 1; f.band.style.left = `${(-340 + u2 * 1600).toFixed(1)}px`; }
  if (f.bloom) f.bloom.style.opacity = (0.055 + 0.03 * Math.sin((2 * Math.PI * t) / 4.1)).toFixed(3);
  return cfg.drift ? c : { x: 0, y: 0 };
}

export const grainIndex = (t, on) => (on ? Math.floor(t * 10 + 1e-6) % 3 : 0);
