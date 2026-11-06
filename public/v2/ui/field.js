// R4-V2 P3-B1: text field. The label is always visible; hint, error and counter are linked by aria-describedby / ids.
// An error is a 2 px red edge (CSS, from aria-invalid) plus an icon line, so it never relies on colour alone.
import { html, raw } from '../core/dom.js';
import { announce } from '../core/a11y.js';
import { attr, icon, safeId, safeLang, oneOf, fmt, plural } from './button.js';

const TYPES = Object.freeze(['text', 'email', 'url', 'number', 'search', 'tel', 'password', 'date', 'time', 'datetime-local', 'textarea']);
// Extra attributes a caller may add: data-*, aria-*, and a short list of plain input attributes. Never style, never on*.
const SAFE_ATTR = /^(?:data-[a-z0-9-]+|aria-[a-z]+|name|autocomplete|inputmode|rows|min|step|pattern|dir|spellcheck|enterkeyhint)$/;
const NEAR_LIMIT = 0.9;
const TEXT = Object.freeze({ required: '(required)', left: { one: '{n} character left', other: '{n} characters left' }, limit: 'Limit reached: {max} characters', count: '{len} / {max}' });

export const counterText = (len, max) => fmt(TEXT.count, { len, max });

/** What a screen reader hears while typing: nothing until 90% of the limit, then the characters left, then the limit. */
export function counterAnnouncement(len, max) {
  if (!(max > 0)) return null;
  if (len >= max) return fmt(TEXT.limit, { max });
  return len >= max * NEAR_LIMIT ? plural(max - len, TEXT.left) : null;
}

function extraAttrs(attrs = {}) {
  return raw(Object.entries(attrs).map(([name, value]) => {
    if (!SAFE_ATTR.test(name)) throw new TypeError(`field: attribute "${name}" is not allowed`);
    return String(attr(name, value === '' ? true : value));
  }).join(''));
}

/** field({ id, label, type, value, hint?, error?, required?, placeholder?, max?, counter?, lang?, attrs? }) */
export function field(props = {}) {
  const p = props;
  const id = safeId(p.id, 'field');
  const type = oneOf(p.type, TYPES, 'text');
  const value = p.value ?? '';
  const describedBy = [p.hint ? `${id}-hint` : '', p.error ? `${id}-err` : ''].filter(Boolean).join(' ');
  const common = html`${attr('id', id)}${attr('aria-describedby', describedBy || null)}${attr('aria-invalid', p.error ? 'true' : null)}${attr('required', p.required ? true : null)}${attr('placeholder', p.placeholder)}${attr('maxlength', p.max > 0 ? Math.floor(p.max) : null)}${attr('lang', safeLang(p.lang))}${attr('data-counter-max', p.counter && p.max > 0 ? Math.floor(p.max) : null)}${extraAttrs(p.attrs)}`;
  const control = type === 'textarea'
    ? html`<textarea class="input"${common}>${value}</textarea>`
    : html`<input class="input" type="${type}" value="${value}"${common}>`;
  return html`<div class="field-box"${attr('data-invalid', p.error ? 'true' : null)}>
<label class="field-label" for="${id}">${p.label}${p.required ? html` <span class="field-req">${TEXT.required}</span>` : ''}</label>
${control}
${p.hint ? html`<p class="hint" id="${id}-hint">${p.hint}</p>` : ''}${p.error ? html`<p class="err" id="${id}-err">${icon('alert')}<span>${p.error}</span></p>` : ''}${p.counter && p.max > 0 ? html`<p class="field-count mono" id="${id}-count">${counterText(String(value).length, Math.floor(p.max))}</p>` : ''}</div>`;
}

/** One input listener: keeps the counter text current and speaks (politely) only when the announcement changes. */
export function bindFieldCounters(root, say = announce) {
  root.addEventListener('input', (ev) => {
    const el = ev.target;
    const max = Number(el?.dataset?.counterMax);
    if (!(max > 0)) return;
    const counter = el.ownerDocument?.getElementById(`${el.id}-count`);
    if (counter) counter.textContent = counterText(el.value.length, max);
    const msg = counterAnnouncement(el.value.length, max);
    if (msg && counter && counter.dataset.said !== msg) say('polite', msg);
    if (counter) counter.dataset.said = msg ?? '';
  });
}
