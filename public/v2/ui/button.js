// R4-V2 P3-B1: button, plus the tiny helpers every primitive shares (icon, attr, safeId, safeLang, oneOf).
// Template functions: each returns escaped markup through the html/raw door (core/dom.js). A plain string passed as text
// is escaped; markup is accepted only as a raw() value. No inline style, no inline handler.
// The words a primitive says on its own are kept at the top of its file and every one can be overridden by a prop; the
// merge captain lifts them into strings/en.js (this package does not own that file).
import { html, raw, esc } from '../core/dom.js';
import { announce } from '../core/a11y.js';

const ICON_RE = /^[a-z0-9-]+$/;
const ID_RE = /^[A-Za-z][\w:-]*$/;
const LANG_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
const SAFE_HREF = /^(?:#[^\s"'<>]*|\/(?!\/)[^\s"'<>]*)$/;
export const VARIANTS = Object.freeze(['primary', 'neo', 'secondary', 'quiet', 'danger', 'icon']);
export const SIZES = Object.freeze(['sm', 'md', 'lg']);

/** An SVG sprite icon (symbol id `i-<name>`). An id that is not a plain name draws nothing. Decorative: aria-hidden. */
export function icon(name, extraClass = '') {
  const id = String(name ?? '').replace(/^i-/, '');
  if (!ICON_RE.test(id)) return raw('');
  const cls = ICON_RE.test(String(extraClass).replace(/ /g, '-')) && extraClass ? `i ${extraClass}` : 'i';
  return raw(`<svg class="${cls}" aria-hidden="true" focusable="false"><use href="#i-${id}"/></svg>`);
}

/** ` name="value"` (escaped), ` name` for true, nothing for null / undefined / false. */
export function attr(name, value) {
  if (value === null || value === undefined || value === false) return raw('');
  return raw(value === true ? ` ${name}` : ` ${name}="${esc(value)}"`);
}

export function safeId(id, where = 'id') {
  if (!ID_RE.test(String(id ?? ''))) throw new TypeError(`${where}: id must be a plain name (letters, digits, - _ :)`);
  return String(id);
}

/** A language tag such as hi-Latn, or null when absent or not a plain tag. */
export const safeLang = (lang) => (LANG_RE.test(String(lang ?? '')) ? String(lang) : null);

export const oneOf = (value, list, fallback) => (list.includes(value) ? value : fallback);

/**
 * Words are whole sentences with {placeholders}, never pieces glued together in code (so they can be lifted into
 * strings/en.js and translated). fmt fills plain text (the html`` door escapes it); an unknown placeholder stays as written.
 */
export const fmt = (template, vars = {}) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));

/** plural(n, { one: '{n} video', other: '{n} videos' }, extraVars?): the form for n (1 is singular; 0 and the rest are plural). */
export const plural = (n, forms, vars = {}) => fmt(forms[n === 1 ? 'one' : 'other'], { n, ...vars });

/** Like fmt, but a value may be markup (a raw() value); the template's own text and plain values are escaped. */
export const fmtHtml = (template, vars = {}) => html`${String(template).split(/\{(\w+)\}/).map((part, i) => (i % 2 ? (vars[part] ?? '') : part))}`;

/** True when the user asked for less motion (the system setting, or the app's own data-motion="reduce"). */
export const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true
  || globalThis.document?.documentElement?.dataset?.motion === 'reduce';

const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';

/**
 * button({ label, variant, size, icon?, action?, href?, disabledReason?, busy?, busyLabel?, ariaLabel?, keyshortcuts?, pressed?, id? })
 * Disabled is aria-disabled plus a visible reason linked by aria-describedby (never the disabled attribute): the reason
 * span follows the button. A link with a reason becomes a button, because a link cannot be unavailable.
 */
export function button(props = {}) {
  const p = props;
  const variant = oneOf(p.variant, VARIANTS, 'secondary');
  const size = oneOf(p.size, SIZES, 'md');
  if (variant === 'icon' && !p.ariaLabel) throw new TypeError('button: an icon-only button needs ariaLabel');
  if (p.href != null && !SAFE_HREF.test(String(p.href))) throw new TypeError('button: href must be an in-app path or hash');
  const reason = p.disabledReason ? String(p.disabledReason) : '';
  const busy = Boolean(p.busy);
  const cls = ['btn', variant === 'secondary' ? '' : `btn-${variant}`, size === 'md' ? '' : `btn-${size}`].filter(Boolean).join(' ');
  const text = busy && p.busyLabel ? p.busyLabel : p.label;
  const whyId = reason ? `${p.id ? safeId(p.id) : `why-${slug(p.action ?? p.label)}`}${p.id ? '-why' : ''}` : '';
  const asLink = p.href != null && !reason;
  const common = html`${attr('id', p.id ? safeId(p.id) : null)}${attr('data-action', p.action)}${attr('aria-label', p.ariaLabel)}${attr('aria-keyshortcuts', p.keyshortcuts)}${attr('aria-pressed', p.pressed === undefined ? null : String(Boolean(p.pressed)))}${attr('aria-busy', busy ? 'true' : null)}${attr('aria-disabled', reason || busy ? 'true' : null)}${attr('aria-describedby', whyId || (p.describedBy ? safeId(p.describedBy) : null))}`;
  const inner = html`${icon(p.icon)}${variant === 'icon' ? '' : text}`;
  const el = asLink ? html`<a class="${cls}" href="${p.href}"${common}>${inner}</a>` : html`<button class="${cls}" type="button"${common}>${inner}</button>`;
  return reason ? html`${el}<span class="btn-why" id="${whyId}">${reason}</span>` : el;
}

/**
 * One capture-phase listener on `root` (call once, for example from app.js): a click on an aria-disabled button does nothing
 * and its visible reason is said politely. `say` is announce() unless a test passes its own.
 */
export function bindDisabledGuard(root, say = announce) {
  root.addEventListener('click', (ev) => {
    const el = ev.target?.closest?.('.btn[aria-disabled="true"]');
    if (!el) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    const whyId = (el.getAttribute('aria-describedby') ?? '').split(' ')[0];
    const reason = whyId ? el.ownerDocument?.getElementById(whyId)?.textContent : '';
    if (reason) say('polite', reason);
  }, true);
}
