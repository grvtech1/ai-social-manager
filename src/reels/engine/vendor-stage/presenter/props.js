// presenter/props.js - small reaction props next to the presenter's head, triggered by word intents (P2.5):
// surprise -> "!" pop, idea -> sparkle burst, thinking -> thought dots, problem -> sweat drop, done -> tick badge.
// Max one prop at a time, seeded and time-pure, drawn as SVG shapes (no text nodes: they sit in the IG rail zone where
// text is not allowed). They live right of the head (x 830-1050, y 1225-1425), clear of every text block.
import { clean } from '../core/beats.js';
import { EASE, prog, popIn, mulberry32 } from '../core/ease.js';

export const PROP_INTENTS = Object.freeze({
  surprise: ['wow', 'whoa', 'huge', 'crazy', 'bawaal', 'gajab', 'massive', 'unbelievable', 'arre'],
  idea: ['idea', 'trick', 'hack', 'simple', 'tip', 'aha', 'smart', 'jugaad'],
  thinking: ['think', 'how', 'why', 'kaise', 'kyun', 'hmm', 'soch', 'socho', 'wonder'],
  problem: ['problem', 'slow', 'bug', 'broken', 'fail', 'failed', 'galat', 'error', 'stuck'],
  done: ['done', 'pass', 'passed', 'green', 'ready', 'works', 'built', 'sorted'],
});
const WORD_PROP = new Map(Object.entries(PROP_INTENTS).flatMap(([k, ws]) => ws.map((w) => [w, k])));
export const PROP_D = 0.95;
export const PROP_BOX = Object.freeze({ x: 830, y: 1225, w: 220, h: 200 });

// [{t, kind, seed, word}] - never two at once: a prop needs the previous one gone + a 0.25 s gap
export function scheduleProps(words, dur, { d = PROP_D, gap = 0.25 } = {}) {
  const out = [];
  words.forEach((w, i) => {
    const kind = WORD_PROP.get(clean(w.w));
    if (!kind) return;
    const t = Math.max(0, w.t - 0.05);
    if (t + d > dur) return;
    if (out.length && t < out[out.length - 1].t + d + gap) return;
    out.push({ t: +t.toFixed(3), kind, seed: 101 + i, word: w.w });
  });
  return out;
}

const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
const SHAPES = {
  surprise: svg(96, 96, '<circle cx="48" cy="48" r="42" fill="var(--orange)" stroke="#15131A" stroke-width="5"/><rect x="42" y="18" width="12" height="38" rx="6" fill="#fff"/><circle cx="48" cy="70" r="7" fill="#fff"/>'),
  done: svg(96, 96, '<circle cx="48" cy="48" r="42" fill="#1E8A5A" stroke="#15131A" stroke-width="5"/><path d="M27 50 L42 64 L70 33" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>'),
  problem: svg(60, 84, '<path d="M30 4 C30 4 6 40 6 56 A24 24 0 0 0 54 56 C54 40 30 4 30 4 Z" fill="#7EC8F0" stroke="#15131A" stroke-width="5"/><ellipse cx="22" cy="54" rx="5" ry="9" fill="#fff" opacity="0.8"/>'),
  dot: svg(40, 40, '<circle cx="20" cy="20" r="16" fill="#FFF8EE" stroke="#15131A" stroke-width="4"/>'),
  spark: svg(30, 30, '<path d="M15 1 L19 11 L29 15 L19 19 L15 29 L11 19 L1 15 L11 11 Z" fill="var(--orange)" stroke="#15131A" stroke-width="2.5"/>'),
};

function node(parent, html, css) {
  const e = document.createElement('div');
  e.style.cssText = `position:absolute;opacity:0;${css}`;
  e.innerHTML = html;
  parent.appendChild(e);
  return e;
}

export function mountProps(root, list) {
  const host = document.createElement('div');
  host.id = 'props';
  host.style.cssText = `position:absolute;left:${PROP_BOX.x}px;top:${PROP_BOX.y}px;width:${PROP_BOX.w}px;height:${PROP_BOX.h}px;z-index:101;pointer-events:none;`;
  root.appendChild(host);
  const items = list.map((p) => {
    const r = mulberry32(p.seed);
    if (p.kind === 'idea') {
      return { p, els: Array.from({ length: 6 }, (_, i) => ({ e: node(host, SHAPES.spark, 'left:95px;top:85px;width:30px;height:30px;'),
        ang: (i / 6) * 2 * Math.PI + r() * 0.6, dist: 55 + r() * 35, s: 0.7 + r() * 0.6, lag: i * 0.03 })) };
    }
    if (p.kind === 'thinking') return { p, els: [16, 22, 30].map((sz, i) => ({ e: node(host, SHAPES.dot, `left:${40 + i * 42}px;top:${120 - i * 38}px;width:40px;height:40px;`), sz, lag: i * 0.12 })) };
    const html = SHAPES[p.kind] || SHAPES.surprise;
    return { p, els: [{ e: node(host, html, p.kind === 'problem' ? 'left:60px;top:70px;' : 'left:62px;top:52px;') }], tilt: (r() - 0.5) * 20 };
  });

  function render(t) {
    items.forEach(({ p, els, tilt }) => {
      const u = t - p.t;
      const live = u >= 0 && u < PROP_D;
      const out = 1 - prog(u, PROP_D - 0.18, 0.18);                       // quick fade at the end
      els.forEach((it) => {
        if (!live) { it.e.style.opacity = '0'; return; }
        if (p.kind === 'idea') {
          const k = EASE.softLand(prog(u, it.lag, 0.45));
          const x = Math.cos(it.ang) * it.dist * k, y = Math.sin(it.ang) * it.dist * k;
          it.e.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${(it.s * popIn(u - it.lag)).toFixed(3)}) rotate(${(90 * k).toFixed(1)}deg)`;
          it.e.style.opacity = (u < it.lag ? 0 : out).toFixed(3);
        } else if (p.kind === 'thinking') {
          const s = popIn(u - it.lag) * (it.sz / 30);
          it.e.style.transform = `translate(0px, ${(-8 * EASE.softLand(prog(u, it.lag, 0.6))).toFixed(2)}px) scale(${s.toFixed(3)})`;
          it.e.style.opacity = (u < it.lag ? 0 : out).toFixed(3);
        } else if (p.kind === 'problem') {
          const k = EASE.gentleIn(prog(u, 0.2, 0.7));
          it.e.style.transform = `translate(0px, ${(34 * k).toFixed(2)}px) scale(${popIn(u).toFixed(3)})`;
          it.e.style.opacity = out.toFixed(3);
        } else {
          it.e.style.transform = `scale(${popIn(u).toFixed(3)}) rotate(${(tilt * (1 - Math.min(1, u / 0.4))).toFixed(2)}deg)`;
          it.e.style.opacity = out.toFixed(3);
        }
      });
    });
  }
  return { render, host };
}
