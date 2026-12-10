// App v5 P1A (PR 2): the Post screen renderers. Pure: model in, markup out (core/html.js escapes every value). No style attributes.
import { html } from '../../core/html.js';
import { aiPick } from '../../ui/ai-pick.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { LIMITS } from './caption.model.js';

const C = STRINGS.caption;
const V = STRINGS.cover;
const NAMES = STRINGS.post.platform;
const TABS = Object.freeze(['instagram', 'youtube', 'facebook']);
const count = (s) => [...String(s ?? '')].length;

/** The "needs a new OK" strip: a title, why, and two buttons (`attr` = the data attribute the page listens on). */
const confirmView = ({ title, why, yes, no, attr }) => html`<div class="confirm" role="alert"><b>${title}</b><span>${why}</span><div class="acts"><button type="button" class="btn sm k" data-${attr}="confirm">${yes}</button><button type="button" class="btn sm" data-${attr}="cancel">${no}</button></div></div>`;

function captionBody(tab, fields, lang) {
  const l = lang ? html` lang="${lang}"` : '';
  if (tab === 'instagram') {
    const f = fields.instagram;
    return html`<label class="fl" for="cap-text">${C.caption}</label><textarea class="in" id="cap-text" rows="5" maxlength="${LIMITS.caption}"${l}>${f.caption}</textarea>
<label class="fl" for="cap-tags">${C.hashtags}</label><input class="in" id="cap-tags" type="text" autocomplete="off"${l} value="${f.hashtags}">`;
  }
  if (tab === 'youtube') {
    const f = fields.youtube;
    return html`<label class="fl" for="cap-title">${C.ytTitle}</label><input class="in" id="cap-title" type="text" autocomplete="off" maxlength="${LIMITS.title}"${l} value="${f.title}">
<label class="fl" for="cap-desc">${C.description}</label><textarea class="in" id="cap-desc" rows="4" maxlength="${LIMITS.description}"${l}>${f.description}</textarea>`;
  }
  return html`<p class="muted">${C.facebook}</p>`;
}

const countText = (tab, fields) => (tab === 'instagram' ? fmt(C.count, { n: count(fields.instagram.caption), max: LIMITS.caption })
  : tab === 'youtube' ? fmt(C.count, { n: count(fields.youtube.title), max: LIMITS.title }) : '');

/**
 * The caption panel: the platform tabs, that platform's fields, Save, and (step 'warn') the "needs a new OK" strip before the save.
 * fields = captionsOf() (or what he typed); lang = the lang attribute of his words (Hinglish captions); error = a refusal to show.
 */
export function captionView({ tab = 'instagram', fields, step = 'edit', dirty = false, busy = false, error = '', lang = '' }) {
  const tabs = TABS.map((k) => html`<button type="button" role="tab" aria-selected="${k === tab ? 'true' : 'false'}" data-tab="${k}"${k === tab ? '' : html` tabindex="-1"`}>${NAMES[k]}</button>`);
  const editable = tab !== 'facebook';
  const save = editable ? html`<button type="button" class="btn sm" data-cap="save"${!dirty || busy ? html` disabled` : ''}>${busy ? C.saving : C.save}</button>` : '';
  return html`<div class="cap"><div class="hd"><div class="seg" role="tablist" aria-label="${C.tabs}">${tabs}</div><span class="muted cnt" id="cap-count">${countText(tab, fields)}</span></div>
<div class="bd" role="tabpanel">${captionBody(tab, fields, lang)}</div>
<div class="ft"><span class="say${error ? ' bad' : ''}" role="status" aria-live="polite">${error}</span>${save}</div>
${step === 'warn' ? confirmView({ title: C.warn, why: C.warnWhy, yes: C.confirm, no: C.cancel, attr: 'cap' }) : ''}</div>`;
}

/** The cover choices (picture buttons; pressed = chosen), the AI PICK note with Undo, and (step 'warn') the "needs a new OK" strip. */
export function coverView(model, { step = 'edit', error = '' } = {}) {
  if (!model.items.length) return html`<p class="empty">${V.none}</p>`;
  const items = model.items.map((c, i) => html`<button type="button" class="cv${c.on ? ' on' : ''}" data-run="${c.run}" data-id="${c.id}" aria-pressed="${c.on ? 'true' : 'false'}" aria-label="${fmt(V.one, { n: i + 1 })}"><img src="${c.url}" alt="" loading="lazy" decoding="async"></button>`);
  return html`<div class="covers">${items}</div>${model.aiPick ? aiPick({ reason: model.aiPick.reason, undoId: 'cover' }) : ''}${error ? html`<p class="say bad" role="alert">${error}</p>` : ''}${step === 'warn' ? confirmView({ title: V.warn, why: V.warnWhy, yes: V.confirm, no: V.cancel, attr: 'cv' }) : ''}`;
}
