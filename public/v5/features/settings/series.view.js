// App v5 (UI3 Settings B3, System): the Series list card as markup. Pure: state in, markup out (core/html.js escapes every value). The frame is written once; the
// list of series (one small form for each), the top line and the foot (Add, Save series, Discard changes, the count and the message) are regions of their own.
// The list is drawn again only when the list itself changes (see itemsKey): typing never draws it, so the box being typed in is never replaced. A phone gets
// words only: no box, no button, no question. Nothing here carries a style attribute (the CSP blocks it).
import { html, raw } from '../../core/html.js';
import { series as S } from '../../strings/en.series.js';
import { LIMITS, PILLARS, itemWords } from './series.model.js';

const fill = (template, vars) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (Object.hasOwn(vars, key) ? String(vars[key]) : whole));
const flag = (name, on) => (on ? raw(` ${name}`) : '');
const REGIONS = Object.freeze(['ser-top', 'ser-items', 'ser-foot']);

/** The region names, in the order they are drawn (the page fills the regions it finds in the frame). */
export const seriesRegionIds = () => REGIONS;

/** The fixed frame of the card: written once (and again when the page is written again). It holds no control. */
export const seriesSkeletonView = () => html`<section class="set-card ser-card" id="ser-card" aria-labelledby="ser-h" tabindex="-1"><h3 id="ser-h">${S.title}</h3><p class="set-hint set-card-sub">${S.sub}</p><div data-region="ser-top"></div><div data-region="ser-items"></div><div data-region="ser-foot"></div></section>`;

/** What decides whether the list must be drawn again: the list changed (rev), a question opened or closed, the state of the read, a phone. Never typing, never a message. */
export const itemsKey = (state, phone) => [state.rev, state.confirm?.uid ?? '', state.status, state.kind ?? '', phone ? 'phone' : 'laptop'].join('|');

const button = ({ act, fid, label, uid = null, primary = false, locked = false, busy = false, aria = null }) => html`<button type="button" class="btn sm${primary ? ' k' : ''}" data-ser="${act}"${uid ? html` data-uid="${uid}"` : ''} data-fid="${fid}"${aria ? html` aria-label="${aria}"` : ''}${flag('aria-disabled="true"', locked)}${flag('aria-busy="true"', busy)}>${label}</button>`;
const retryButton = (fid) => html`<button type="button" class="btn sm" data-ser="retry" data-fid="retry:${fid}">${S.retry}</button>`;
const reloadButton = (fid) => html`<button type="button" class="btn sm" data-ser="reload" data-fid="reload:${fid}">${S.reload}</button>`;

function message(m) {
  if (!m) return '';
  const extra = m.retry ? html` ${retryButton('msg')}` : m.reload ? html` ${reloadButton('msg')}` : '';
  return html`<p class="acc-msg" role="${m.tone === 'error' ? 'alert' : 'status'}" data-tone="${m.tone}" data-kind="${m.kind}">${m.text}${extra}</p>`;
}

function topView(state, phone) {
  if (state.status === 'failed') {
    const again = state.kind === 'stale' ? reloadButton('part') : retryButton('part');
    return html`<p class="acc-state" role="alert"><span>${S.readFailed}</span> ${again}</p>`;
  }
  return phone ? html`<p class="set-note" data-tone="info">${S.phoneLine}</p>` : '';
}

const hintOf = (field) => fill(S.fields[field].hint, { min: LIMITS.seconds.min, max: LIMITS.seconds.max });

/** One box: its label tied to it, its hint, and the names the page finds it by (data-uid, data-field, data-fid). */
function boxView(d, field, control) {
  const id = `ser-in-${d.uid}-${field}`;
  const hint = hintOf(field);
  const described = hint ? html` aria-describedby="ser-h-${d.uid}-${field}"` : '';
  const hintLine = hint ? html`<span class="set-hint" id="ser-h-${d.uid}-${field}">${hint}</span>` : '';
  return html`<div class="ser-field"><label class="set-label" for="${id}">${S.fields[field].label}</label>${control(id, described)}${hintLine}</div>`;
}

const names = (d, field) => html` data-ser-in data-uid="${d.uid}" data-field="${field}" data-fid="in:${d.uid}:${field}"`;
// maxlength is counted in UTF-16 units (an emoji is two) and the app counts characters (an emoji is one): twice the limit, so a box never stops typing before the app would.
const textBox = (d, field, max) => boxView(d, field, (id, described) => html`<input class="set-in" type="text" id="${id}" value="${d[field]}" maxlength="${max}" autocomplete="off" autocapitalize="off" spellcheck="false"${described}${names(d, field)}>`);

function pillarBox(d) {
  return boxView(d, 'pillar', (id, described) => html`<select class="set-in" id="${id}"${described}${names(d, 'pillar')}>${PILLARS.map((p) => html`<option value="${p}"${flag('selected', p === d.pillar)}>${S.pillars[p]}</option>`)}</select>`);
}

function secondsBox(d) {
  return boxView(d, 'durationSeconds', (id, described) => html`<input class="set-in" type="number" id="${id}" value="${d.durationSeconds}" min="${LIMITS.seconds.min}" max="${LIMITS.seconds.max}" step="1" inputmode="numeric"${described}${names(d, 'durationSeconds')}>`);
}

function demoBox(d) {
  const id = `ser-in-${d.uid}-needsDemo`;
  return html`<div class="ser-field"><label class="set-opt" for="${id}"><input type="checkbox" id="${id}"${names(d, 'needsDemo')}${flag('checked', d.needsDemo === true)}><span>${S.fields.needsDemo.label}</span></label></div>`;
}

function removeQuestion(state, index) {
  const words = itemWords(state.draft, index);
  return html`<div class="confirm acc-confirm ser-confirm" role="alertdialog" aria-labelledby="ser-cf-t" aria-describedby="ser-cf-d" data-ser-confirm="remove"><b id="ser-cf-t">${fill(S.removeTitle, { item: words })}</b><div id="ser-cf-d">${S.removeBody}</div><div class="acts"><button type="button" class="btn sm" data-ser="cancel" data-fid="cancel">${S.cancel}</button><button type="button" class="btn sm k" data-ser="confirm" data-fid="confirm">${S.removeConfirm}</button></div></div>`;
}

function itemView(state, d, index) {
  const asked = state.confirm?.uid === d.uid ? removeQuestion(state, index) : '';
  const remove = button({ act: 'remove', fid: `remove:${d.uid}`, uid: d.uid, label: S.remove, aria: fill(S.removeAria, { item: itemWords(state.draft, index) }) });
  return html`<li class="ser-item" id="ser-i-${d.uid}"><fieldset class="ser-fs"><legend class="ser-legend">${fill(S.itemTitle, { n: index + 1 })}</legend>${textBox(d, 'id', LIMITS.id.max)}${textBox(d, 'name', LIMITS.name.max * 2)}${pillarBox(d)}${textBox(d, 'format', LIMITS.format.max * 2)}${secondsBox(d)}${demoBox(d)}<div class="acc-act">${remove}</div>${asked}</fieldset></li>`;
}

/** What a phone reads for one series: its place and name, then its kind, format, length and whether it needs a demo. */
function wordsView(d, index, draft) {
  const bits = [S.pillars[d.pillar] ?? '', d.format.trim() || S.ro.noFormat, fill(S.ro.seconds, { n: d.durationSeconds }), d.needsDemo === true ? S.ro.demo : S.ro.noDemo];
  return html`<li class="ser-item ser-ro-item"><b class="ser-legend">${itemWords(draft, index)}</b><span class="set-hint">${bits.filter(Boolean).join(', ')}</span></li>`;
}

function itemsRegion(state, phone) {
  if (state.status !== 'ready') return '';
  const rows = state.draft.map((d, i) => (phone ? wordsView(d, i, state.draft) : itemView(state, d, i)));
  return html`<ol class="ser-list">${rows}</ol>`;
}

function footView(state, phone) {
  const known = state.status === 'ready';
  const count = known ? html`<p class="set-hint ser-count">${fill(S.count, { n: state.draft.length })}</p>` : '';
  const locked = state.busy;
  const buttons = !known || phone ? '' : html`<div class="acc-act">${button({ act: 'add', fid: 'add', label: S.add, locked })}${button({ act: 'save', fid: 'save', label: S.save, primary: true, locked, busy: state.busy })}${button({ act: 'revert', fid: 'revert', label: S.discard, locked })}</div>`;
  return html`${count}${buttons}${message(state.message)}`;
}

/** Every region's markup from the controller's state: { [region]: markup }. `phone` = this page may not change anything (words only). */
export function seriesRegionViews(state, { phone = false } = {}) {
  return Object.freeze({ 'ser-top': topView(state, phone), 'ser-items': itemsRegion(state, phone), 'ser-foot': footView(state, phone) });
}
