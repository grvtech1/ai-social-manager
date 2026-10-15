// Typing and clicking on a captured page: a re-creation of what a report says was done on it (15 Oct:
// the tip typed into the real police form, then "Submit"). The cursor comes in and clicks into the
// form field, the text appears at a typing pace behind a caret, then the cursor presses the button
// and its stamp lands. The live page was only captured, never filled in or submitted, so the clip
// carries a "Re-creation" tag. Planning and drawing (SVG) only; page-motion.js puts it on the frames.
import { measure } from './fonts.js';
import { escXml } from './slides.js';
import { findPhrase, tokensOf } from './page-text.js';

export const TYPE_CPS = 22; // letters a second: a quick typist
const CURSOR_IN = 0.9; // the cursor comes in this long before its first click
const MOVE = 0.6; // and moves from one target to the next in this long
const KEY_GAP = 0.1; // a key tick at most every 0.1 s (one per letter is a buzz)
const RIPPLE = 0.4; // a click's ring lasts this long
export const RECREATION_TAG = 'Re-creation';
const MAX_FIELD_W = 1200; // CSS px
const MAX_FIELD_H = 600;
const FOCUS = '#1A73E8';
const INK = '#202124';

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, k) => a + (b - a) * k;
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const union = (rects) => {
  const x0 = Math.min(...rects.map((r) => r[0]));
  const y0 = Math.min(...rects.map((r) => r[1]));
  return [x0, y0, Math.max(...rects.map((r) => r[0] + r[2])) - x0, Math.max(...rects.map((r) => r[1] + r[3])) - y0];
};

/** How a field's text is set (CSS px): a text box (several lines) or a one-line input. */
export function fieldStyle(field) {
  const [, , w, h, kind] = field;
  const multi = kind === 'textarea' || h > 56;
  const size = multi ? 15 : clamp(h * 0.5, 12, 18);
  return { multi, size, lineH: Math.round(size * 1.38 * 10) / 10, pad: multi ? 9 : clamp((h - size) / 2, 4, 12), padX: clamp(w * 0.02, 6, 12) };
}

/**
 * Lines of `text` within `width` at `size` (word wrap; a word wider than the line is broken), as
 * character ranges [{ start, end }] into the text. A one-line field keeps one line (it scrolls).
 */
export function wrapLines(text, width, size, { multi = true, measureFn = (s) => measure(s, size, 400) } = {}) {
  if (!multi) return [{ start: 0, end: text.length }];
  const lines = [];
  let start = 0;
  while (start < text.length) {
    let end = start;
    let lastBreak = -1;
    while (end < text.length && measureFn(text.slice(start, end + 1)) <= width) {
      if (text[end] === ' ') lastBreak = end;
      end += 1;
    }
    if (end >= text.length) {
      lines.push({ start, end: text.length });
      break;
    }
    // Break after the last space on the line, else inside the word (never an empty line).
    const cut = lastBreak >= start ? lastBreak + 1 : Math.max(start + 1, end);
    lines.push({ start, end: cut });
    start = cut;
  }
  return lines;
}

/** A button of the capture (its label) or, for older captures, the words of the label on the page. */
export function findTarget(meta, label) {
  const want = tokensOf(label).join(' ');
  if (!want) return null;
  const buttons = (meta.buttons ?? []).filter((b) => tokensOf(String(b[4] ?? '')).join(' ') === want);
  if (buttons.length) return { rect: [buttons[0][0], buttons[0][1], buttons[0][2], buttons[0][3]], label: String(buttons[0][4]) };
  const hit = findPhrase(meta.words ?? [], label, { blocks: meta.blocks ?? null });
  return hit ? { rect: union(hit.rects), label: hit.text } : null;
}

/**
 * The typing and the click on the scene's clock. `wordTime(word)`: when a spoken word starts (or
 * null); `after`: when the highlights are done. Returns { type, click, cursor, clicks, sounds,
 * cameraMarks, missing } (type/click null when not asked for or not on the page).
 */
export function planInteraction({ meta, spec, wordTime, after = 0, duration }) {
  const missing = [];
  // A short point squeezes it all into its time: the cursor's way in, the typing (always finished),
  // the click. A long text in a short point types fast; the Studio preview shows how fast.
  const lead = clamp(duration * 0.22, 0.3, CURSOR_IN + 0.35);
  const reserve = spec.click ? Math.min(1.4, duration * 0.3) : Math.min(0.6, duration * 0.15);
  let type = null;
  if (spec.type) {
    const f = (meta.fields ?? [])[spec.type.field];
    if (!f) missing.push(`form field ${spec.type.field + 1}`);
    else {
      // A form field is never drawn bigger than a real one could be (its size came from the page).
      const rect = [f[0], f[1], Math.min(f[2], MAX_FIELD_W), Math.min(f[3], MAX_FIELD_H)];
      const style = fieldStyle(f);
      const text = String(spec.type.text);
      const at = clamp(wordTime(spec.type.word) ?? Math.max(lead, after + 0.6), lead, Math.max(lead, duration - reserve - 0.25));
      const cps = Math.max(TYPE_CPS, text.length / Math.max(0.25, duration - reserve - at));
      type = { rect, style, text, lines: wrapLines(text, rect[2] - 2 * style.padX, style.size, { multi: style.multi }), at, cps, end: at + text.length / cps };
    }
  }
  let click = null;
  if (spec.click) {
    const target = findTarget(meta, spec.click.text);
    if (!target) missing.push(spec.click.text);
    else {
      const asked = wordTime(spec.click.word);
      let at = asked ?? (type ? type.end + Math.min(0.7, reserve * 0.5) : Math.max(lead, after + 0.6));
      // A click asked for before the typing could end: the typing speeds up to finish first.
      if (type && at < type.end + 0.15) {
        const cps = Math.max(type.cps, type.text.length / Math.max(0.15, at - 0.15 - type.at));
        type = { ...type, cps, end: type.at + type.text.length / cps };
        at = Math.max(at, type.end + 0.15);
      }
      at = clamp(at, lead, Math.max(lead, duration - Math.min(0.5, reserve * 0.4)));
      const stamp = spec.click.stamp ? { text: spec.click.stamp.text, kind: spec.click.stamp.kind ?? 'warn', at: Math.min(duration - 0.3, at + 0.15), anchor: target.rect, side: 'right' } : null;
      click = { rect: target.rect, label: target.label, at, stamp };
    }
  }
  // The cursor (page coordinates): in from the lower right, a click into the field, aside while
  // typing, over to the button, a click.
  const targets = [
    ...(type ? [{ t: type.at - 0.15, x: type.rect[0] + Math.min(42, type.rect[2] * 0.3), y: type.rect[1] + Math.min(type.rect[3] / 2, 20) }] : []),
    ...(click ? [{ t: click.at, x: click.rect[0] + click.rect[2] / 2, y: click.rect[1] + click.rect[3] / 2 }] : []),
  ];
  const cursor = [];
  // Keys always move forward in time (a short text leaves little room between the two clicks).
  const key = (k) => cursor.push({ ...k, t: Math.max(k.t, (cursor.at(-1)?.t ?? -Infinity) + 0.02) });
  if (targets.length) {
    const first = targets[0];
    // Its way in takes CURSOR_IN, less when the click comes early in a short point.
    const way = Math.min(CURSOR_IN, Math.max(0.2, first.t - 0.05));
    key({ t: first.t - way, x: first.x + 230, y: first.y + 270, alpha: 0 });
    key({ t: first.t - way + Math.min(0.2, way / 3), x: first.x + 200, y: first.y + 236, alpha: 1 });
    targets.forEach((p, i) => {
      const prev = cursor[cursor.length - 1];
      if (i > 0 && p.t - MOVE > prev.t) key({ ...prev, t: p.t - MOVE });
      key({ t: p.t - 0.05, x: p.x, y: p.y, alpha: 1 });
      // Out of the way of the text being typed.
      if (i === 0 && type) key({ t: Math.min(type.at + 0.35, type.end + 0.1), x: p.x + 30, y: p.y + 36, alpha: 1 });
    });
  }
  const clicks = targets.map((p) => ({ t: p.t, x: p.x, y: p.y }));
  const sounds = clicks.map((c) => ({ t: c.t, kind: 'click' }));
  if (type) {
    let last = -1;
    for (let k = 0; k < type.text.length; k += 1) {
      const t = type.at + k / type.cps;
      if (t > type.end) break;
      if (t - last >= KEY_GAP) {
        sounds.push({ t, kind: 'key' });
        last = t;
      }
    }
  }
  if (click?.stamp) sounds.push({ t: click.stamp.at, kind: 'pop' });
  // What the camera frames, and when: the field as the cursor reaches it, then the button in a band
  // as wide as the form (a button alone was framed at full zoom and cut the form, 15 Oct).
  const band = click && (type
    ? [Math.min(type.rect[0], click.rect[0]), click.rect[1] - 40, Math.max(type.rect[0] + type.rect[2], click.rect[0] + click.rect[2]) - Math.min(type.rect[0], click.rect[0]), click.rect[3] + 80]
    : [Math.max(0, click.rect[0] - 260), click.rect[1] - 40, click.rect[2] + 520, click.rect[3] + 80]);
  const cameraMarks = [
    ...(type ? [{ rects: [type.rect], block: null, at: type.at - 0.15 }] : []),
    ...(click ? [{ rects: [band], block: null, at: click.at }] : []),
  ];
  return { type, click, cursor, clicks, sounds: sounds.sort((a, b) => a.t - b.t), cameraMarks, missing };
}

/** The cursor at time t: { x, y, alpha } (page coordinates), or null before it comes in. */
export function cursorAt(keys, t) {
  if (!keys.length || t < keys[0].t) return null;
  const last = keys[keys.length - 1];
  if (t >= last.t) return { x: last.x, y: last.y, alpha: last.alpha };
  let i = 0;
  while (keys[i + 1].t < t) i += 1;
  const a = keys[i];
  const b = keys[i + 1];
  const k = easeInOut(clamp((t - a.t) / Math.max(1e-6, b.t - a.t)));
  return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), alpha: lerp(a.alpha, b.alpha, k) };
}

/** How many letters are typed at time t. */
export const typedAt = (type, t) => (t < type.at ? 0 : Math.min(type.text.length, Math.floor((t - type.at) * type.cps + 1e-9)));

/**
 * The inside of the field at time t, drawn at `z` screen px per CSS px: white once typing starts
 * (the placeholder goes, as in a browser), the letters typed so far (a text box scrolls to keep
 * the caret in view), the caret, and the browser's focus ring from the click on.
 * Returns { svg, w, h, ox, oy } (ox/oy: where the drawing starts, CSS px from the field's corner).
 */
export function fieldSvg(type, t, z, { focused = true, clickAt = Infinity } = {}) {
  const [, , fw, fh] = type.rect;
  const ring = 3; // CSS px of room for the focus ring around the field
  const w = Math.max(2, Math.ceil((fw + 2 * ring) * z));
  const h = Math.max(2, Math.ceil((fh + 2 * ring) * z));
  const n = typedAt(type, t);
  const st = type.style;
  const parts = [];
  if (focused) parts.push(`<rect x="${(ring - 1) * z}" y="${(ring - 1) * z}" width="${(fw + 2) * z}" height="${(fh + 2) * z}" rx="${4 * z}" fill="none" stroke="${FOCUS}" stroke-width="${2 * z}"/>`);
  if (t >= type.at) {
    parts.push(`<rect x="${(ring + 2) * z}" y="${(ring + 2) * z}" width="${Math.max(0, fw - 4) * z}" height="${Math.max(0, fh - 4) * z}" fill="#fff"/>`);
    const caretLine = Math.max(0, type.lines.findIndex((l) => n <= l.end && (n > l.start || l.start === 0 || n === l.start)));
    const fits = st.multi ? Math.max(1, Math.floor((fh - 2 * st.pad) / st.lineH)) : 1;
    const top = Math.max(0, caretLine - fits + 1);
    const shown = type.lines.slice(top, top + fits);
    let caret = null;
    shown.forEach((l, i) => {
      const s = type.text.slice(l.start, Math.min(l.end, Math.max(l.start, n)));
      const baseline = ring + st.pad + st.size * 0.82 + i * st.lineH;
      // A one-line input scrolls sideways once the text is wider than the field.
      const width = measure(s, st.size, 400);
      const shift = !st.multi ? Math.max(0, width - (fw - 2 * st.padX - 4)) : 0;
      if (s.trim()) parts.push(`<text x="${(ring + st.padX - shift) * z}" y="${baseline * z}" font-family="Inter" font-weight="400" font-size="${st.size * z}" fill="${INK}">${escXml(s)}</text>`);
      if (top + i === caretLine) caret = { x: ring + st.padX - shift + width + 1, y: baseline - st.size * 0.9 };
    });
    // Solid while typing, then blinking (as a browser's caret) until the button is pressed.
    const on = t <= type.end + 0.05 || (t < clickAt && Math.floor((t - type.end) / 0.53) % 2 === 1);
    if (caret && on) parts.push(`<rect x="${caret.x * z}" y="${caret.y * z}" width="${Math.max(1, 1.2 * z)}" height="${st.size * 1.12 * z}" fill="${INK}"/>`);
  }
  const clip = `<clipPath id="f"><rect x="0" y="0" width="${w}" height="${h}"/></clipPath>`;
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs>${clip}</defs><g clip-path="url(#f)">${parts.join('')}</g></svg>`, w, h, ox: -ring, oy: -ring };
}

/** The mouse pointer (screen px; its tip at 2, 2), pressed a little smaller. */
export function cursorSvg(sf, pressed = false) {
  const s = sf * (pressed ? 0.9 : 1);
  const w = Math.ceil(34 * sf);
  const h = Math.ceil(46 * sf);
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><g transform="translate(2 2) scale(${s})">`
      + '<path d="M0 0 L0 33 L8.5 25.5 L14 38 L20 35.5 L14.5 23.2 L25.5 23.2 Z" fill="#fff" stroke="#111" stroke-width="2.2" stroke-linejoin="round"/></g></svg>',
    w,
    h,
  };
}

/** A click's ring, `k` (0–1) of the way through: it grows and fades. */
export function rippleSvg(sf, k) {
  const r = (10 + 30 * k) * sf;
  const size = Math.ceil(2 * (40 * sf + 4));
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="${FOCUS}" fill-opacity="${(0.28 * (1 - k)).toFixed(3)}" stroke="${FOCUS}" stroke-opacity="${(0.9 * (1 - k)).toFixed(3)}" stroke-width="${3 * sf}"/></svg>`, w: size, h: size };
}

/**
 * The "Re-creation" tag: a pill sized for the browser bar (`barH` screen px), where it never
 * covers the page.
 */
export function tagSvg(sf, colors, barH) {
  const h = Math.ceil(barH * 0.7);
  const size = Math.round(h * 0.5);
  const w = Math.ceil(measure(RECREATION_TAG, size, 700) + 26 * sf);
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${h / 2}" fill="${colors.background}" fill-opacity="0.92"/>`
      + `<text x="${w / 2}" y="${h / 2 + size * 0.36}" font-family="Inter" font-weight="700" font-size="${size}" fill="#fff" text-anchor="middle">${escXml(RECREATION_TAG)}</text></svg>`,
    w,
    h,
  };
}

/** Clicks whose ring is showing at t: [{ x, y, k }]. */
export const ripplesAt = (clicks, t) => clicks.filter((c) => t >= c.t && t < c.t + RIPPLE).map((c) => ({ x: c.x, y: c.y, k: (t - c.t) / RIPPLE }));

/** Whether the pointer is pressed at t (just after each click). */
export const pressedAt = (clicks, t) => clicks.some((c) => t >= c.t && t < c.t + 0.12);

