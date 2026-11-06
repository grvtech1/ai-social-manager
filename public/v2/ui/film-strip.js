// R4-V2 P3-B1: the film strip on Today: 8 frames (01-08), one per stage, each a link to the stage list. The numbers are text.
// A YOU chip marks Record, Review and Ready when they hold videos (these wait for you). A changed frame flashes once (300 ms)
// and its number counts up (300 ms, settle); with reduced motion the final number is written at once, and a timer
// guarantees the final value even if animation frames never run.
import { html } from '../core/dom.js';
import { reducedMotion, fmt, plural } from './button.js';

const FRAMES = Object.freeze([
  ['idea', 'Idea'], ['writing', 'Writing'], ['record', 'Record'], ['editing', 'Editing'],
  ['review', 'Review'], ['ready', 'Ready'], ['scheduled', 'Scheduled'], ['live', 'Live'],
]);
const YOU_STAGES = Object.freeze(['record', 'review', 'ready']);
const COUNT_UP_MS = 300;
const GUARD_MS = 340;
const TEXT = Object.freeze({
  title: { one: 'Your pipeline · {n} video', other: 'Your pipeline · {n} videos' },
  needYou: { one: '{n} needs you', other: '{n} need you' },
  frame: '{stage}: {n}',
  frameYou: '{stage}: {n}, needs you',
  navLabel: 'Videos by stage',
  you: 'YOU',
});
const frameCode = (i) => String(i + 1).padStart(2, '0');

const clean = (n) => (Number.isInteger(n) && n > 0 ? n : 0);

/** filmStrip({ counts: { idea, writing, ... }, needsYou: number, flash?: { <stage>: true } }) */
export function filmStrip({ counts = {}, needsYou = 0, flash = {} } = {}) {
  const total = FRAMES.reduce((sum, [key]) => sum + clean(counts[key]), 0);
  const frames = FRAMES.map(([key, label], i) => {
    const n = clean(counts[key]);
    const you = YOU_STAGES.includes(key) && n > 0;
    const cls = ['frame', `st-${key}`, you ? 'you' : '', n === 0 ? 'zero' : '', flash[key] ? 'flash' : ''].filter(Boolean).join(' ');
    return html`<li><a class="${cls}" href="#/videos?stage=${key}" aria-label="${fmt(you ? TEXT.frameYou : TEXT.frame, { stage: label, n })}"><span class="fc mono" aria-hidden="true">${frameCode(i)}</span>${you ? html`<span class="chip" aria-hidden="true">${TEXT.you}</span>` : ''}<span class="pn num" aria-hidden="true" data-pn="${key}">${n}</span><span class="pl mono" aria-hidden="true">${label}</span></a></li>`;
  });
  return html`<section class="today-film" aria-labelledby="h-film"><div class="film-cap"><h2 class="mono" id="h-film">${plural(total, TEXT.title)}</h2><span class="mono">${plural(clean(needsYou), TEXT.needYou)}</span></div><nav class="film" aria-label="${TEXT.navLabel}"><ol class="film-frames">${frames}</ol></nav></section>`;
}

const settle = (p) => 1 - (1 - p) ** 3;

/** Writes `to` into el: counting up from `from` over 300 ms, or at once with reduced motion. env is for tests. */
export function countTo(el, from, to, env = {}) {
  const { reduced = reducedMotion, now = () => performance.now(), raf = (fn) => requestAnimationFrame(fn), setTimeoutFn = setTimeout } = env;
  const still = typeof reduced === 'function' ? reduced() : reduced;
  if (still || from === to) { el.textContent = String(to); return; }
  const t0 = now();
  let over = false;
  const step = () => {
    if (over) return;
    const p = Math.min(1, (now() - t0) / COUNT_UP_MS);
    el.textContent = String(Math.round(from + (to - from) * settle(p)));
    if (p < 1) raf(step); else over = true;
  };
  el.textContent = String(from);
  raf(step);
  setTimeoutFn(() => { over = true; el.textContent = String(to); }, GUARD_MS);
}

/** After a refresh: every number in `root` counts from its old value (prev, or 0) to the new one (next). */
export function runFilmCounts(root, prev, next, env = {}) {
  for (const el of root.querySelectorAll('[data-pn]')) {
    const key = el.getAttribute('data-pn');
    countTo(el, clean(prev?.[key]), clean(next?.[key]), env);
  }
}
