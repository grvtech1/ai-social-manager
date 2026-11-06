// R4-V2 P3-B1: the living poster. A video's first still drawn in the card style (blue, pink or neo: the three styles card-style.js
// has). A medium or large one holds four stills and shows one, chosen by data-frame; a small one is the first still only.
// Decorative (aria-hidden): the readable title is always in the row text next to it. Colours are CSS tokens; no style attribute.
import { html, raw } from '../core/dom.js';
import { oneOf, reducedMotion } from './button.js';

export const POSTER_STYLES = Object.freeze(['blue', 'pink', 'neo']);
export const FRAME_COUNT = 4;
export const CYCLE_MS = 700;
const TEXT = Object.freeze({ brand: 'AI PopUp', step: 'Step 1, shown on screen', outro: 'One AI trick a day. Follow.' });
const HOOK_HEAD_WORDS = 2;
const HOOK_TAIL_WORDS = 3;

/** "*Free* tool for you": text between stars is highlighted (a <mark>); everything is escaped. */
function caption(hook) {
  return raw(String(hook).split('*').map((part, i) => (i % 2 ? html`<mark>${part}</mark>` : html`${part}`)).join(''));
}

function defaultHook(short) {
  const words = String(short).split(/\s+/).filter(Boolean);
  return `*${words.slice(0, HOOK_HEAD_WORDS).join(' ')}* ${words.slice(HOOK_HEAD_WORDS, HOOK_HEAD_WORDS + HOOK_TAIL_WORDS).join(' ')}`;
}

/** poster({ video: { short|title, hook?, style? }, size: 'sm'|'md'|'lg', live?, brand? }); brand is the app name (strings file), TEXT.brand when absent. */
export function poster({ video = {}, size = 'md', live = false, brand = TEXT.brand } = {}) {
  const look = oneOf(video.style, POSTER_STYLES, 'blue');
  const short = video.short ?? video.title ?? '';
  const first = html`<div class="fr fr0"><div class="ps-band"><span class="ps-label">${brand}</span><span class="ps-title">${short}</span></div><div class="ps-dots"></div></div>`;
  if (size === 'sm') return html`<div class="poster poster-sm ps-${look}" aria-hidden="true">${first}</div>`;
  const cls = ['poster', `ps-${look}`, size === 'lg' ? 'lg' : ''].filter(Boolean).join(' ');
  const scrub = live ? raw(' data-live="true" data-scrub-zone') : '';
  return html`<div class="${cls}" data-frame="0"${scrub} aria-hidden="true">${first}<div class="fr fr1"><p class="cap">${caption(video.hook ?? defaultHook(short))}</p></div><div class="fr fr2"><div class="panel"><span class="ps-badge">1</span><span>${TEXT.step}</span></div></div><div class="fr fr3"><span class="ps-label">${brand}</span><p class="big">${TEXT.outro}</p></div></div>`;
}

/** Which still (0-3) the pointer is over, for a poster that starts at `left` and is `width` wide. */
export function frameAt(x, left, width) {
  if (!(width > 0)) return 0;
  return Math.max(0, Math.min(FRAME_COUNT - 1, Math.floor(((x - left) / width) * FRAME_COUNT)));
}

function setFrame(poster, frame) {
  poster.setAttribute('data-frame', String(frame));
  poster.parentNode?.querySelector?.('.segs')?.setAttribute('data-frame', String(frame));
}

/**
 * Pointer scrub (live posters) and the keyboard equivalent: focus on a control with data-cycle="<poster selector>" plays the
 * stills, one per 700 ms. With reduced motion nothing plays by itself; the pointer scrub stays (the user drives it).
 */
export function bindPosterScrub(root, env = {}) {
  const { reduced = reducedMotion, setIntervalFn = setInterval, clearIntervalFn = clearInterval } = env;
  let timer = null;
  root.addEventListener('pointermove', (ev) => {
    const zone = ev.target?.closest?.('[data-scrub-zone]');
    if (!zone) return;
    const r = zone.getBoundingClientRect();
    setFrame(zone, frameAt(ev.clientX, r.left, r.width));
  });
  root.addEventListener('pointerout', (ev) => {
    const zone = ev.target?.closest?.('[data-scrub-zone]');
    if (zone && !zone.contains(ev.relatedTarget)) setFrame(zone, 0);
  });
  root.addEventListener('focusin', (ev) => {
    clearIntervalFn(timer);
    const sel = ev.target?.closest?.('[data-cycle]')?.getAttribute('data-cycle');
    const target = sel && !reduced() ? root.querySelector(sel) : null;
    if (!target) return;
    let frame = 0;
    timer = setIntervalFn(() => { frame = (frame + 1) % FRAME_COUNT; setFrame(target, frame); }, CYCLE_MS);
  });
  root.addEventListener('focusout', (ev) => {
    const sel = ev.target?.closest?.('[data-cycle]')?.getAttribute('data-cycle');
    if (!sel) return;
    clearIntervalFn(timer);
    const target = root.querySelector(sel);
    if (target) setFrame(target, 0);
  });
}
