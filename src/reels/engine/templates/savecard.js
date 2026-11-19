// savecard.js - SAVE CARD template (v1.3): the end card a viewer screenshots or saves. Contract (bar-v2 saveCard): the beat lasts 2.0-2.5 s, the card shows
// 3-5 rows, every text >= 30 px, everything inside the hero band (y 330-1200). Rows land one by one in the first 0.6 s, then the card holds (a slow push keeps
// it alive) and a small "SAVE" stamp pops on the first declared event. DOM only (engine/props.js + engine/util.js): no page change, not in the cache key.
// params: { title: "3 cheezein yaad rakho", rows: ["row one", "row two", "row three"], stamp: "SAVE" } - rows beyond 5 are not drawn, fewer than 3 is a bad card.
// Rules: pure in t (no Date, Math.random, timers, CSS animation); mark() every text box; text only from the spec (numbers must be in the sources file).
import { el, mark, clamp, lerp, settle, easeInOut, softPunch, springDamped } from 'engine/util.js';
import { card, label, stamp } from 'engine/props.js';

const BOX = { x: 90, y: 400, w: 900, h: 720 };

export default {
  id: 'savecard', theme: 'paper',
  async build(stage, ctx) {
    const events = (ctx.beat.events || []).map((e) => e - ctx.a);
    const rows = (Array.isArray(ctx.params.rows) ? ctx.params.rows : []).slice(0, 5).map(String);
    const step = 104, h = Math.min(BOX.h, 150 + Math.max(3, rows.length) * step + 30);       // the card fits its rows (never a big empty box), centred in the band
    const top = BOX.y + Math.round((BOX.h - h) / 2);
    const c = card(stage, { x: BOX.x, y: top, w: BOX.w, h, name: 'save-card', halftone: false });   // no separate halftone layer: it would not follow the card's push
    label(c, { x: 48, y: 40, text: String(ctx.params.title || 'yaad rakho'), css: 'font-size:46px;font-weight:800;font-family:Inter;color:var(--ink);max-width:800px;', name: 'save-title', kind: 'text' });
    const rowEls = rows.map((txt, i) => {
      const r = el('div', '', `position:absolute;left:48px;top:${150 + i * step}px;width:804px;display:flex;align-items:center;gap:22px;`, c);
      el('div', '', 'flex:none;width:54px;height:54px;border-radius:50%;background:#FF6B35;color:#fff;font:800 32px Inter;display:flex;align-items:center;justify-content:center;', r, String(i + 1));
      const tx = el('div', '', 'font-size:36px;font-weight:700;line-height:1.15;color:var(--ink);', r, txt);
      mark(tx, `save-row-${i}`, 'text');
      return r;
    });
    const st = stamp(stage, { x: 730, y: top - 40, text: String(ctx.params.stamp || 'SAVE'), size: 50, name: 'save-stamp' });
    return {
      layers: 2,
      update(t) {
        const arrive = settle(t, 0, 0.3);
        c.style.opacity = arrive.toFixed(3);
        c.style.transform = `translateY(${((1 - easeInOut(arrive)) * 36).toFixed(1)}px) scale(${lerp(1, 1.025, clamp(t / Math.max(1, ctx.dur))).toFixed(4)})`;
        rowEls.forEach((r, i) => { const u = settle(t, 0.12 + i * 0.12, 0.25); r.style.opacity = u.toFixed(3); r.style.transform = `translateX(${((1 - u) * -28).toFixed(1)}px)`; });
        const e0 = events.length ? events[0] : 0.8, p = softPunch(t, e0);
        st.style.opacity = t >= e0 ? 1 : 0;
        st.style.transform = `translateY(${p.dy.toFixed(1)}px) rotate(-7deg) scale(${(springDamped(t - e0, 14, 0.5) * p.s).toFixed(3)})`;
      },
    };
  },
};
