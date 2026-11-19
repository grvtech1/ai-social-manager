// cursordemo.js - PROOF template (v1.3): a real screenshot in a window card, the existing cursor (engine/props.js cursor) travels on an eased arc to the thing
// that matters, clicks (clickRing) exactly on the first declared event, then the view zooms in on the click point. Use it for the "proof by 5 s" beat
// (flag the beat proof: true). DOM only: no page change, not in the cache key.
// params: { shot: "shots/app.png" (a key of spec.assets: served as assets/<key>), click: [x, y] (px inside the screenshot area, 800 x 560), from: [x, y],
//           url: "app.example" (the window's url pill), source: "// screenshot: <where, when>" (small source label), zoom: 1.12 }
// No screenshot yet = a plain panel, so the template renders at once. Never an invented screen: a real screenshot, or a drawn one with ONE small DEMO label.
// Rules: pure in t (no Date, Math.random, timers, CSS animation); mark() every box the gate should see; text >= 22 px.
import { el, mark, clamp, lerp, settle, easeInOut } from 'engine/util.js';
import { windowCard, label, cursor, clickRing } from 'engine/props.js';

const WIN = { x: 140, y: 400, w: 800, h: 610 };                     // body = 800 x 560 under the 50 px title bar

export default {
  id: 'cursordemo', theme: 'paper',
  async build(stage, ctx) {
    const events = (ctx.beat.events || []).map((e) => e - ctx.a);
    const tClick = events.length ? events[0] : Math.min(0.9, ctx.dur * 0.4);
    const win = windowCard(stage, { x: WIN.x, y: WIN.y, w: WIN.w, h: WIN.h, name: 'demo-window', url: String(ctx.params.url || 'app.local') });
    const view = el('div', '', 'position:absolute;left:0;top:0;width:800px;height:560px;overflow:hidden;', win.body);
    const inner = el('div', '', 'position:absolute;left:0;top:0;width:800px;height:560px;transform-origin:0 0;', view);
    if (ctx.params.shot) {
      const img = el('img', '', 'position:absolute;left:0;top:0;width:800px;height:560px;object-fit:cover;display:block;', inner);
      img.src = `assets/${String(ctx.params.shot)}`;
      mark(img, 'demo-shot', 'free');
    } else {
      el('div', '', 'position:absolute;inset:0;background:repeating-linear-gradient(0deg,rgba(21,19,26,0.06) 0 2px,transparent 2px 48px);', inner);
      label(inner, { x: 600, y: 500, text: 'DEMO', css: 'font-size:24px;font-weight:700;color:var(--mute);', name: 'demo-tag', kind: 'text' });
    }
    if (ctx.params.source) label(stage, { x: WIN.x, y: WIN.y + WIN.h + 26, text: String(ctx.params.source), cls: 'src', name: 'demo-src', kind: 'text' });
    const [cx, cy] = Array.isArray(ctx.params.click) ? ctx.params.click.map(Number) : [520, 300];
    const [fx, fy] = Array.isArray(ctx.params.from) ? ctx.params.from.map(Number) : [120, 470];
    const zoom = Math.min(1.25, Math.max(1, Number(ctx.params.zoom) || 1.12));
    const cur = cursor(stage);
    const ring = clickRing(stage, {});
    const X0 = WIN.x, Y0 = WIN.y + 50;                                // frame px of the screenshot's top-left
    return {
      layers: 3,
      update(t) {
        const arrive = settle(t, 0, 0.28);
        win.card.style.opacity = arrive.toFixed(3);
        win.card.style.transform = `translateY(${((1 - easeInOut(arrive)) * 30).toFixed(1)}px)`;
        // the cursor arrives on an eased arc (quadratic curve, control point above the line) exactly at the click
        const u = easeInOut(clamp((t - 0.1) / Math.max(0.2, tClick - 0.1)));
        const mx = (fx + cx) / 2, my = Math.min(fy, cy) - 140;
        const px = (1 - u) * (1 - u) * fx + 2 * (1 - u) * u * mx + u * u * cx, py = (1 - u) * (1 - u) * fy + 2 * (1 - u) * u * my + u * u * cy;
        // after the click the view zooms in on the click point (the cursor rides along)
        const z = lerp(1, zoom, easeInOut(clamp((t - tClick - 0.12) / 0.6)));
        inner.style.transform = `translate(${(cx - cx * z).toFixed(1)}px,${(cy - cy * z).toFixed(1)}px) scale(${z.toFixed(4)})`;
        const sx = cx + (px - cx) * z, sy = cy + (py - cy) * z;
        const press = t >= tClick && t < tClick + 0.12 ? 0.9 : 1;
        cur.style.left = `${(X0 + sx).toFixed(1)}px`; cur.style.top = `${(Y0 + sy).toFixed(1)}px`;
        cur.style.transform = `scale(${press})`;
        ring(t, tClick, X0 + cx, Y0 + cy);
      },
    };
  },
};
