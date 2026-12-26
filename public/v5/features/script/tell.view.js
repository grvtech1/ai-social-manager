// UI3, Script screen: "What was wrong?", one slip of paper where he just changed something: five short answers, a line of his own, and then the rule
// the app could learn from it, in words, with "Yes, remember". Pure: ui.tell (tell.model.js TELL_QUIET) in, markup out. Styles: css/script-tries.css.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { TELL as T } from '../../strings/en.script-tries.js';

const off = (on) => (on ? html` disabled` : '');
const button = (act, label, busy, cls = 'btn sm') => html`<button type="button" class="${cls}" data-tell="${act}"${off(busy)}>${label}</button>`;
const choices = (busy, more = '') => html`<div class="ways-picks" role="group" aria-labelledby="tell-q">${T.tags.map((t) => html`<button type="button" class="ways-pick" data-tell-tag="${t.tag}"${off(busy)}>${t.label}</button>`)}${more}</div>`;

/** One row of answers; the free line is behind the last of them. */
const askView = (tell) => html`<div class="ways-top"><h4 id="tell-q">${T.title}</h4>${button('later', T.later, tell.busy)}</div><p class="tell-why">${T.why}</p>
${choices(tell.busy, html`<button type="button" class="ways-pick" data-tell="free" aria-expanded="${tell.free ? 'true' : 'false'}"${off(tell.busy)}>${T.free}</button>`)}${tell.free ? html`<label class="ways-own" for="tell-own">${T.own}<input type="text" id="tell-own" maxlength="500" autocomplete="off" value="${tell.own}"${off(tell.busy)}></label><div class="acts">${button('say', T.say, tell.busy)}</div>` : ''}`;

const sortView = (tell) => html`<h4 id="tell-q">${T.sort}</h4>${choices(tell.busy)}<div class="acts">${button('close', T.close, tell.busy)}</div>`;

const ruleView = (rule, i, busy) => html`<li class="tell-rule"><p>${rule.state === 'had' ? fmt(T.had, { rule: rule.text }) : rule.text}</p>${rule.note && rule.state === 'open' ? html`<p class="tell-why">${rule.note}</p>` : ''}
${rule.message ? html`<p class="${rule.state === 'open' ? 'say bad' : 'tell-ok'}" role="status">${rule.message}</p>` : ''}
${rule.state === 'open' ? html`<button type="button" class="btn sm" data-tell-yes="${i}"${off(busy)}>${T.yes}</button>` : rule.state === 'yes' ? html`<button type="button" class="btn sm" data-tell-undo="${i}"${off(busy)}>${T.undo}</button>` : ''}</li>`;

const rulesView = (tell) => {
  const asks = tell.rules.some((r) => r.state !== 'had');
  return html`<h4 id="tell-q">${fmt(T.kept, { what: tell.kept })}</h4>${tell.rules.length ? html`${asks ? html`<p class="tell-why">${T.rule}</p>` : ''}<ul class="tell-rules">${tell.rules.map((r, i) => ruleView(r, i, tell.busy))}</ul>` : html`<p class="tell-why">${T.thanks}</p>`}
<div class="acts">${button('close', tell.rules.some((r) => r.state === 'open') ? T.no : T.close, tell.busy)}</div>`;
};

/** The slip, only at the place he changed (`at`: a line's id, 'old' or 'two'). */
export function tellView(tell, at) {
  if (!tell || tell.at === null || tell.at !== at) return '';
  const body = { ask: askView, sort: sortView, rules: rulesView }[tell.step](tell);
  return html`<section class="tell" aria-labelledby="tell-q" tabindex="-1" data-hold="tell">${body}${tell.error ? html`<p class="say bad" role="alert">${tell.error}</p>` : ''}${tell.busy ? html`<p class="sr" role="status">${T.busy}</p>` : ''}</section>`;
}
