// R4-V2 P3-B3: the top tab bar (plan 3.3 railNav, drawn as the v6 tab bar) and the count badges every bar shares.
// Pure string builders (no DOM at load, so node --test can run them). F2's hooks are kept: data-nav, data-shell="more", the
// t-cal / t-x width classes. The tab bar has one arrangement; CSS decides which tabs show at which width (looks/reelpop.css).
import { NAV } from '../../core/routes.js';
import { STRINGS as S } from '../../strings/en.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
/** Fills {name} holes; a name that is not given stays as it is. */
export const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (hole, k) => (k in vars ? String(vars[k]) : hole));
const SAY_GAP_MS = 50;

/**
 * A status line that is spoken again even when the words are the same: emptied at once, written after a short gap. For a line INSIDE an
 * open modal sheet (the page's own live regions are inert while a modal is open). `timers` is { setTimeout, clearTimeout }.
 */
export function createSayer(el, timers = globalThis) {
  let pending = null;
  const cancel = () => { if (pending !== null) { timers.clearTimeout(pending); pending = null; } };
  const say = (text) => {
    cancel();
    el.textContent = '';
    pending = timers.setTimeout(() => { pending = null; el.textContent = text; }, SAY_GAP_MS);
  };
  return { say, cancel };
}

export const icon = (name) => `<svg class="i" width="24" height="24" aria-hidden="true" focusable="false"><use href="#i-${esc(name)}"/></svg>`;

// Which nav item carries which badge (plan 2.1: Ideas has none) and the badge colour: red = problems, yellow = needs you.
const BADGE_OF = Object.freeze({ today: 'problems', videos: 'videos', inbox: 'inbox', posts: 'posts' });
const BADGE_CLASS = Object.freeze({ problems: 'c-bad', videos: 'c-you', inbox: '', posts: 'c-you' });
const MAX_SHOWN = 99;

/** What a badge shows: hidden at 0, while unknown or when it is not a count; words for the screen reader; "99+" on the face. */
export function countView(key, n) {
  const words = S.counts[key];
  if (!words || !Number.isInteger(n) || n <= 0) return { hidden: true, text: '', label: '' };
  return { hidden: false, text: n > MAX_SHOWN ? `${MAX_SHOWN}+` : String(n), label: fill(n === 1 ? words.one : words.other, { n }) };
}

/** One badge in the markup. It is always there (hidden until a count arrives), so applyCounts() only changes its text. */
export function countBadge(key, n) {
  const v = countView(key, n);
  const cls = ['count', BADGE_CLASS[key]].filter(Boolean).join(' ');
  return v.hidden
    ? `<span class="${cls}" data-count="${key}" role="img" hidden></span>`
    : `<span class="${cls}" data-count="${key}" role="img" aria-label="${esc(v.label)}">${esc(v.text)}</span>`;
}

export const badgeFor = (navKey, counts = {}) => {
  const key = BADGE_OF[navKey];
  return key ? countBadge(key, counts[key]) : '';
};

/** A page that lives behind More marks the More button as current too. */
export const inMore = (route, navItems = NAV) => navItems.some((n) => n.key === route && n.phone === 'more');

const current = (on) => (on ? ' aria-current="page"' : '');

/** The tabs and the More button, for #tab-nav. `route` is the nav key of the open page (the router's route.nav). */
export function railNav({ route = '', counts = {}, navItems = NAV } = {}) {
  const tab = (n) => {
    const cls = n.tab ? ` class="${esc(n.tab)}"` : '';
    return `<a${cls} href="${esc(n.hash)}" data-nav="${esc(n.key)}"${current(n.key === route)}>${icon(n.icon)}<span class="lbl">${esc(S.nav[n.key])}</span>${badgeFor(n.key, counts)}</a>`;
  };
  const more = `<button class="nav-more" type="button" data-shell="more" data-nav="more" aria-haspopup="dialog"${current(inMore(route, navItems))}>${icon('more')}<span class="lbl">${esc(S.nav.more)}</span></button>`;
  return navItems.filter((n) => n.tab !== null).map(tab).join('') + more;
}

/** Writes new counts into every badge under `root`. A key that is missing or not a positive whole number hides its badge. */
export function applyCounts(root, counts = {}) {
  for (const el of root.querySelectorAll('[data-count]')) {
    const v = countView(el.dataset.count, counts[el.dataset.count]);
    el.hidden = v.hidden;
    el.textContent = v.text;
    if (v.hidden) el.removeAttribute('aria-label');
    else el.setAttribute('aria-label', v.label);
  }
}

/** Counts arrive as a window event: window.dispatchEvent(new CustomEvent('app:counts', { detail: { problems, videos, inbox, posts } })). */
export function bindCounts(win = window, doc = document) {
  const on = (e) => applyCounts(doc, e.detail ?? {});
  win.addEventListener('app:counts', on);
  return () => win.removeEventListener('app:counts', on);
}
