// reactprops.js - v1.3b opt-in REACTION PROPS (plan P2.3): spec presenter.props: true draws presenter.propEvents [[t, kind]] (pose-plan.mjs --props writes them).
// Small SVG shapes, no text (they sit beside the presenter, near the IG zones where text is not allowed), above-left of the head, ONE at a time: a prop needs
// the previous one gone + a 0.25 s gap. Each pops in on popIn (page/util.js, the Stage spring) and fades out over its last 0.18 s. Pure in t.
// The 8 kinds = PROP_KINDS of the v1.3 bar file (test/reactprops.test.mjs checks both lists; the page never imports it). propSchedule / propState are pure (node tests import them);
// only mountReactProps touches the DOM. Off by default: without presenter.props the engine never calls mountReactProps.
import { clamp, popIn } from './util.js';

export const PROP_D = 0.95, PROP_GAP = 0.25, PROP_FADE = 0.18;
export const PROP_BOX = Object.freeze({ x: 580, y: 1204, w: 120, h: 120 });
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" width="110" height="110" viewBox="0 0 110 110">${body}</svg>`;
const INK = '#15131A', ORANGE = '#FF6B35', W = 'stroke="#15131A" stroke-width="5"';
export const PROP_SVG = Object.freeze({
  bulb: svg(`<path d="M55 12 C33 12 22 29 22 45 C22 58 30 66 36 73 L36 82 L74 82 L74 73 C80 66 88 58 88 45 C88 29 77 12 55 12 Z" fill="#FFD84D" ${W}/><rect x="38" y="84" width="34" height="14" rx="5" fill="#FFF8EE" ${W}/><path d="M47 52 L55 64 L63 52" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`),
  question: svg(`<circle cx="55" cy="55" r="46" fill="${ORANGE}" ${W}/><path d="M40 42 C40 27 52 22 58 22 C68 22 74 30 74 38 C74 50 60 52 58 60 L58 66" fill="none" stroke="#fff" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/><circle cx="58" cy="83" r="7.5" fill="#fff"/>`),
  check: svg(`<circle cx="55" cy="55" r="46" fill="#1E8A5A" ${W}/><path d="M31 57 L48 73 L80 38" fill="none" stroke="#fff" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>`),
  cross: svg(`<circle cx="55" cy="55" r="46" fill="#D9342B" ${W}/><path d="M36 36 L74 74 M74 36 L36 74" fill="none" stroke="#fff" stroke-width="11" stroke-linecap="round"/>`),
  spark: svg(`<path d="M55 6 L66 42 L104 55 L66 68 L55 104 L44 68 L6 55 L44 42 Z" fill="${ORANGE}" ${W} stroke-linejoin="round"/><circle cx="55" cy="55" r="8" fill="#FFF8EE"/>`),
  arrow: svg(`<path d="M22 88 L70 40 M44 32 L78 32 L78 66" fill="none" stroke="${INK}" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"/><path d="M22 88 L70 40 M44 32 L78 32 L78 66" fill="none" stroke="${ORANGE}" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>`),
  clock: svg(`<circle cx="55" cy="55" r="46" fill="#FFF8EE" ${W}/><path d="M55 55 L55 27 M55 55 L75 66" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round"/><circle cx="55" cy="55" r="6" fill="${ORANGE}"/>`),
  heart: svg(`<path d="M55 96 C38 80 10 64 10 38 C10 22 22 12 35 12 C45 12 51 18 55 26 C59 18 65 12 75 12 C88 12 100 22 100 38 C100 64 72 80 55 96 Z" fill="#E8344E" ${W} stroke-linejoin="round"/><ellipse cx="34" cy="36" rx="7" ry="10" fill="#fff" opacity="0.7"/>`),
});

/** [[t, kind]] -> [{ t, kind }] sorted, known kinds and finite times only, never two at once (previous prop gone + PROP_GAP) */
export function propSchedule(events) {
  const ok = (Array.isArray(events) ? events : []).filter((e) => Array.isArray(e) && typeof e[0] === 'number' && Number.isFinite(e[0]) && Object.hasOwn(PROP_SVG, e[1]));
  const out = [];
  [...ok].sort((a, b) => a[0] - b[0]).forEach(([t, kind]) => { if (!out.length || t >= out[out.length - 1].t + PROP_D + PROP_GAP) out.push({ t, kind }); });
  return out;
}

/** the prop on screen at t: { kind, s (scale), o (opacity) } or null */
export function propState(list, t) {
  for (const p of list) {
    const u = t - p.t;
    if (u >= 0 && u < PROP_D) return { kind: p.kind, s: popIn(u), o: clamp(u / 0.1) * (1 - clamp((u - (PROP_D - PROP_FADE)) / PROP_FADE)) };
  }
  return null;
}

/** draws the props of `events` into root (z-index 101: over the presenter, whose hand may reach the box); -> { render(t) } */
export function mountReactProps(root, events) {
  const list = propSchedule(events), host = document.createElement('div');
  host.id = 'reactprops';
  host.style.cssText = `position:absolute;left:${PROP_BOX.x}px;top:${PROP_BOX.y}px;width:${PROP_BOX.w}px;height:${PROP_BOX.h}px;z-index:101;pointer-events:none;`;
  const els = {};
  [...new Set(list.map((p) => p.kind))].forEach((k) => {
    const e = document.createElement('div');
    e.style.cssText = 'position:absolute;left:5px;top:5px;width:110px;height:110px;opacity:0;transform-origin:50% 85%;';
    e.innerHTML = PROP_SVG[k];
    host.appendChild(e); els[k] = e;
  });
  root.appendChild(host);
  return {
    render(t) {
      const st = propState(list, t);
      for (const [k, e] of Object.entries(els)) {
        if (st && st.kind === k) { e.style.opacity = st.o.toFixed(3); e.style.transform = `scale(${st.s.toFixed(3)})`; } else e.style.opacity = '0';
      }
    },
  };
}
