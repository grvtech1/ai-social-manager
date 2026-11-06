// props.js - crafted prop builders (cards, windows, stamps, tape, pins, cursor). DOM only, positions in frame px.
import { el, mark } from './util.js';

export const TB = 50;   // window title bar height (title text is 22 px)

export function card(parent, { x, y, w, h, name, cls = '', css = '', halftone = true, shadow = 10 }) {
  const c = el('div', 'card ' + cls, `left:${x}px;top:${y}px;width:${w}px;height:${h}px;box-shadow:${shadow}px ${shadow}px 0 var(--shadow);${css}`, parent);
  if (halftone) el('div', 'halftone', `left:${x + shadow + 8}px;top:${y + shadow + 8}px;width:${w}px;height:${h}px;`, parent);
  if (name) mark(c, name, 'card');
  return c;
}

// browser / terminal style window: title bar with dots + url pill. body = the area under the bar.
export function windowCard(parent, { x, y, w, h, name, url = '', dark = false, css = '', shadow = 10 }) {
  const dk = dark ? '--ink:#F4F0E8;--mute:rgba(244,240,232,0.62);background:#15131A;border-color:#15131A;' : '';
  const c = card(parent, { x, y, w, h, name, css: dk + css, shadow });
  const bar = el('div', 'titlebar', '', c);
  el('i', 'tdot', '', bar); el('i', 'tdot', '', bar); el('i', 'tdot o', '', bar);
  el('div', 'url', '', bar, url);
  const body = el('div', '', `position:absolute;left:0;right:0;top:${TB}px;bottom:0;`, c);
  return { card: c, body, bar };
}

export function tape(parent, x, y, rot = -6, w = 120) {
  return el('div', 'tape', `left:${x}px;top:${y}px;width:${w}px;transform:rotate(${rot}deg);z-index:5;`, parent);
}
export function pin(parent, x, y) { return el('div', 'pin', `left:${x}px;top:${y}px;z-index:5;`, parent); }

export function stamp(parent, { x, y, text, size = 56, rot = -7, name, css = '' }) {
  const s = el('div', 'stamp', `left:${x}px;top:${y}px;font-size:${size}px;transform:rotate(${rot}deg);${css}`, parent, text);
  if (name) mark(s, name, 'solid');
  return s;
}

export function chip(parent, { x, y, text, or = false, name, css = '' }) {
  const c = el('div', 'chip' + (or ? ' or' : ''), `left:${x}px;top:${y}px;${css}`, parent, text);
  if (name) mark(c, name, 'solid');
  return c;
}

export function label(parent, { x, y, text, cls = 'lbl', css = '', name, kind = 'text' }) {
  const l = el('div', cls, `left:${x}px;top:${y}px;${css}`, parent, text);
  if (name) mark(l, name, kind);
  return l;
}

export function cursor(parent) {
  const c = el('div', 'cursor', 'left:0;top:0;', parent,
    '<svg viewBox="0 0 24 24" width="46" height="46"><path d="M3 2 L3 19 L8 14.5 L11.5 22 L14.5 20.5 L11 13.5 L18 13 Z" fill="#fff" stroke="#15131A" stroke-width="1.7" stroke-linejoin="round"/></svg>');
  return c;
}

export function roughFilter(root) {
  const d = document.createElement('div');
  d.innerHTML = '<svg width="0" height="0" style="position:absolute"><filter id="rough" x="-5%" y="-5%" width="110%" height="110%">' +
    '<feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="2" seed="7" result="n"/>' +
    '<feDisplacementMap in="SourceGraphic" in2="n" scale="3.4"/></filter></svg>';
  root.appendChild(d.firstChild);
}

// sourced fact chip for the strip left of the presenter (value + source, both >= 22 px). y = top.
export function factChip(parent, { x, y, v, s, gold = false, name }) {
  const c = el('div', 'fact', `left:${x}px;top:${y}px;`, parent, `<div class="v${gold ? ' gold' : ''}">${v}</div><div class="s">${s}</div>`);
  if (name) mark(c, name, 'solid');
  return c;
}

// "device" frame (round 6, prop variety): thick plastic body, vent row, 4 screws, LED. No title bar, no tape.
export function deviceCard(parent, { x, y, w, h, name }) {
  const c = card(parent, { x, y, w, h, name, css: 'border-width:4px;border-radius:30px;', shadow: 12 });
  for (let i = 0; i < 18; i++) el('i', '', `position:absolute;left:${112 + i * 22}px;top:20px;width:10px;height:10px;border-radius:50%;background:var(--ink);opacity:0.55;`, c);
  [[16, 16], [w - 44, 16], [16, h - 44], [w - 44, h - 44]].forEach(([sx, sy]) => el('i', 'screw', `left:${sx}px;top:${sy}px;`, c));
  const led = el('i', '', `position:absolute;left:${w - 112}px;top:16px;width:24px;height:24px;border-radius:50%;background:#FF6B35;border:3px solid var(--ink);`, c);
  return { card: c, led };
}

// scoreboard panel (dark): orange bezel, corner screws, no title bar
export function scoreboardPanel(parent, { x, y, w, h, name }) {
  const c = card(parent, { x, y, w, h, name, css: 'border:6px solid #FF6B35;border-radius:26px;background:#0B0D14;', shadow: 12 });
  [[14, 14], [w - 46, 14], [14, h - 46], [w - 46, h - 46]].forEach(([sx, sy]) => el('i', 'screw', `left:${sx}px;top:${sy}px;border-color:#F4F0E8;background:#12141E;`, c));
  return { card: c };
}

// pinned chart paper: plain sheet, 4 pins, dotted ruling, no title bar
export function pinnedPaper(parent, { x, y, w, h, name }) {
  const c = card(parent, { x, y, w, h, name, css: 'border-radius:8px;background-image:radial-gradient(rgba(21,19,26,0.16) 1.5px, transparent 2px);background-size:30px 30px;' });
  [[14, 14], [w - 40, 14], [14, h - 40], [w - 40, h - 40]].forEach(([px, py]) => pin(c, px, py));
  return { card: c };
}

// scan bar: a soft light stripe sweeping a card interior (one of the beat events). rgb = '255,107,53'.
export function scanBar(parent, { x, y, w, h, rgb = '255,107,53', alpha = 0.18, width = 90, z = 7 }) {
  const wrap = el('div', '', `position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;overflow:hidden;pointer-events:none;z-index:${z};`, parent);
  const bar = el('div', '', `position:absolute;top:0;height:100%;width:${width}px;transform:skewX(-18deg);background:linear-gradient(90deg,rgba(${rgb},0),rgba(${rgb},${alpha}) 50%,rgba(${rgb},0));`, wrap);
  return (t, period = 1.3, phase = 0) => { const u = (((t / period) + phase) % 1 + 1) % 1; bar.style.left = `${(-width * 1.6 + u * (w + width * 2.4)).toFixed(1)}px`; };
}

// expanding click ring at (x,y): k = (t - t0) / dur
export function clickRing(parent, { color = '#FF6B35', z = 41 }) {
  const r = el('i', '', `position:absolute;border:5px solid ${color};border-radius:50%;pointer-events:none;opacity:0;z-index:${z};`, parent);
  return (t, t0, x, y, dur = 0.45, max = 46) => {
    const k = (t - t0) / dur;
    if (k < 0 || k > 1) { r.style.opacity = 0; return; }
    const rad = 8 + max * k;
    r.style.left = `${(x - rad).toFixed(1)}px`; r.style.top = `${(y - rad).toFixed(1)}px`;
    r.style.width = `${(2 * rad).toFixed(1)}px`; r.style.height = `${(2 * rad).toFixed(1)}px`; r.style.opacity = (0.9 * (1 - k)).toFixed(2);
  };
}
