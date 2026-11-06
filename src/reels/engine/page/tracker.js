// tracker.js - the persistent tracker widget (1-5 slots + percent cell, bottom-left). When a slot's number is spoken a spark flies from where
// that number sits in the hero (slot.from) into its slot (0.4 s arc with a trail), the slot pops (+9 %) and a ring bursts; the header icon
// brightens as the tracker fills. cfg = { title, icon, slots:[{n, u, t, from?}] }. Everything is a pure function of t.
import { el, mark, smooth } from './util.js';

const POP_DUR = 0.15, POP_OVER = 0.09, FLIGHT = 0.40;
export const TRACKER = { x: 36, y: 1380, w: 324, h: 218 };
const slotPos = (i) => ({ x: 9 + (i % 3) * 105, y: 38 + Math.floor(i / 3) * 76 });
export const slotCentre = (i) => ({ x: TRACKER.x + 3 + slotPos(i).x + 48, y: TRACKER.y + 3 + slotPos(i).y + 35 });

const ICONS = {
  bulb: '<svg viewBox="0 0 30 40" width="24" height="32"><path d="M15 2 C6 2 2 9 4 16 C5.5 20 9 22 9 27 L21 27 C21 22 24.5 20 26 16 C28 9 24 2 15 2 Z" fill="currentColor" stroke="#15131A" stroke-width="2.2" stroke-linejoin="round"/><rect x="9" y="29" width="12" height="4" rx="1.5" fill="#15131A"/><rect x="10.5" y="34" width="9" height="4" rx="1.5" fill="#15131A"/></svg>',
  dot: '<svg viewBox="0 0 30 40" width="24" height="32"><circle cx="15" cy="20" r="11" fill="currentColor" stroke="#15131A" stroke-width="2.4"/></svg>',
};

function popScale(t, t0) {
  if (t < t0) return 1;
  const u = (t - t0) / POP_DUR;
  if (u < 1) return 0.72 + (1 + POP_OVER - 0.72) * (1 - Math.pow(1 - u, 2));
  return 1 + POP_OVER * (1 - smooth(0, 1, (u - 1) / 0.8));
}

export function trackerState(slots, t) {
  const on = slots.map((m) => t >= m.t);
  const count = on.filter(Boolean).length;
  return { on, count, next: count < slots.length ? count : -1, pct: Math.round((100 * count) / slots.length) };
}

const bez = (f, c, to, u) => ({ x: (1 - u) * (1 - u) * f[0] + 2 * (1 - u) * u * c.x + u * u * to.x, y: (1 - u) * (1 - u) * f[1] + 2 * (1 - u) * u * c.y + u * u * to.y });
const ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);

export function buildTracker(root, host, cfg) {
  const slotsCfg = cfg.slots;
  host.innerHTML = '';
  host.style.cssText = `left:${TRACKER.x}px;top:${TRACKER.y}px;width:${TRACKER.w}px;height:${TRACKER.h}px;`;
  const c = el('div', 'card', `width:${TRACKER.w}px;height:${TRACKER.h}px;`, host);
  mark(host, 'tracker', 'solid');
  const hd = el('div', 'tk-h', '', c, `<span style="display:flex;align-items:center;gap:8px"><i class="bulb" style="display:inline-block;line-height:0;color:#C9C5BA">${ICONS[cfg.icon] || ICONS.dot}</i><span>${cfg.title || ''}</span></span><b></b>`);
  const cnt = hd.querySelector('b'), bulb = hd.querySelector('.bulb');
  const slots = slotsCfg.map((d, i) => {
    const p = slotPos(i);
    const sl = el('div', 'slot', `left:${p.x}px;top:${p.y}px;`, c, '<span class="n">?</span><span class="u">&nbsp;</span>');
    mark(sl.querySelector('.n'), `slot-value-${i}`, 'free');
    return sl;
  });
  const pp = slotPos(5);
  const pct = el('div', 'pct', `left:${pp.x}px;top:${pp.y}px;`, c, '0%');
  const bar = el('div', 'tk-bar', '', c, '<i style="display:block;height:100%;background:#FF6B35;width:0%"></i>');
  const fillEl = bar.firstChild;
  const trail = Array.from({ length: 9 }, () => el('i', '', 'position:absolute;border-radius:50%;background:#FF6B35;z-index:70;opacity:0;pointer-events:none;', root));
  const spark = el('i', '', 'position:absolute;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;background:radial-gradient(circle,#FFE2C9 0%,#FF8A55 45%,#FF6B35 70%);box-shadow:0 0 20px 8px rgba(255,107,53,0.55);z-index:72;opacity:0;pointer-events:none;', root);
  const ring = el('i', '', 'position:absolute;border:5px solid #FF6B35;border-radius:50%;z-index:71;opacity:0;pointer-events:none;', root);
  const isDark = () => root.classList.contains('dark');

  const update = (t) => {
    const st = trackerState(slotsCfg, t);
    let flash = 0, flying = false, bursting = false;
    slotsCfg.forEach((m, i) => {
      const s = slots[i], n = s.querySelector('.n'), u = s.querySelector('.u');
      const on = st.on[i], next = st.next === i;
      s.classList.toggle('on', on);
      s.classList.toggle('next', next);
      n.textContent = on ? m.n : '?';
      u.innerHTML = on ? m.u : '&nbsp;';
      s.style.transform = on ? `scale(${popScale(t, m.t).toFixed(3)})` : 'scale(1)';
      s.style.opacity = on || next ? 1 : 0.72;
      s.style.background = '';
      if (next) {   // the armed slot breathes at 2 Hz: dashed outline + orange tint + "?" swell
        const k = 0.5 + 0.5 * Math.sin(2 * Math.PI * 2 * t);
        s.style.borderColor = isDark() ? `rgba(244,240,232,${(0.35 + 0.65 * k).toFixed(2)})` : `rgba(21,19,26,${(0.35 + 0.65 * k).toFixed(2)})`;
        s.style.background = `rgba(255,107,53,${(0.05 + 0.20 * k).toFixed(3)})`;
        n.style.transform = `scale(${(1 + 0.18 * k).toFixed(3)})`;
      } else { s.style.borderColor = ''; n.style.transform = 'scale(1)'; }
      if (on) flash = Math.max(flash, Math.max(0, 1 - (t - m.t) / 0.35));
      const from = m.from;
      if (!from) return;
      const tl = m.t - FLIGHT, to = slotCentre(i);
      if (t >= tl && t <= m.t) {
        flying = true;
        const ctrl = { x: Math.min(from[0], to.x) - 150, y: (from[1] + to.y) / 2 - 80 };
        const uu = ease((t - tl) / FLIGHT), p = bez(from, ctrl, to, uu);
        spark.style.left = `${p.x.toFixed(1)}px`; spark.style.top = `${p.y.toFixed(1)}px`; spark.style.opacity = 1;
        spark.style.transform = `scale(${(0.8 + 0.5 * uu).toFixed(2)})`;
        trail.forEach((d, k) => {
          const q = bez(from, ctrl, to, ease(Math.max(0, (t - tl - 0.03 * (k + 1)) / FLIGHT))), sz = 18 - k * 1.6;
          d.style.left = `${(q.x - sz / 2).toFixed(1)}px`; d.style.top = `${(q.y - sz / 2).toFixed(1)}px`;
          d.style.width = `${sz}px`; d.style.height = `${sz}px`; d.style.opacity = (0.55 - k * 0.055).toFixed(2);
        });
      } else if (t > m.t && t < m.t + 0.45) {
        bursting = true;
        const k = (t - m.t) / 0.45, r = 18 + 62 * k;
        ring.style.left = `${(to.x - r).toFixed(1)}px`; ring.style.top = `${(to.y - r).toFixed(1)}px`;
        ring.style.width = `${(2 * r).toFixed(1)}px`; ring.style.height = `${(2 * r).toFixed(1)}px`; ring.style.opacity = (0.85 * (1 - k)).toFixed(2);
      }
    });
    if (!flying) { spark.style.opacity = 0; trail.forEach((d) => { d.style.opacity = 0; }); }
    if (!bursting) ring.style.opacity = 0;
    cnt.textContent = `${st.count}/${slotsCfg.length}`;
    pct.textContent = `${st.pct}%`;
    fillEl.style.width = `${st.pct}%`;
    // the icon brightens as the tracker fills (+ a flash on every landing)
    const b = Math.min(1, st.count / slotsCfg.length + 0.25 * flash);
    bulb.style.color = `rgb(${Math.round(201 + 54 * b)},${Math.round(197 - 3 * b)},${Math.round(186 - 110 * b)})`;
    bulb.style.filter = `drop-shadow(0 0 ${(2 + 12 * b).toFixed(1)}px rgba(255,150,40,${(0.15 + 0.8 * b).toFixed(2)}))`;
  };
  update.state = (t) => trackerState(slotsCfg, t);
  return update;
}
