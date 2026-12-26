// App v5 Ideas, Sources: where stories come from: on or off, when each last worked and why not, add and remove (asks first). Pure.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { sourceHealth } from './lists.model.js';
import { whenText } from './words.js';

const S = W.sources;

const healthLine = (s, now) => {
  const h = sourceHealth(s);
  if (h.state === 'never') return html`<p class="muted">${S.never}</p>`;
  const when = whenText(h.at, now);
  if (h.state === 'ok') return html`<p class="muted">${fmt(S.worked, { when, n: h.items })}</p>`;
  return html`<p class="cut-error">${fmt(S.failed, { when, why: fmt(S.error[h.error.key], { n: h.error.n }) })}</p>`;
};

const addForm = (values, say) => html`<form class="slip own" data-form="source" novalidate><h3>${S.add}</h3>
<label class="f"><span>${S.name}</span><input class="in" name="name" maxlength="80" value="${values.name ?? ''}" data-focus="src:name"></label>
<label class="f"><span>${S.url}</span><input class="in" type="url" name="url" maxlength="500" value="${values.url ?? ''}" placeholder="${W.paste.placeholder}" data-focus="src:url"></label>
<label class="f"><span>${S.kind}</span><select class="in" name="kind" data-focus="src:kind">${['rss', 'atom'].map((k) => html`<option value="${k}"${values.kind === k ? html` selected` : ''}>${S.kinds[k]}</option>`)}</select></label>
<label class="f tick"><input type="checkbox" name="official" data-focus="src:official"${values.official ? html` checked` : ''}> <span>${S.official}</span></label>
${say ? html`<p class="cut-error" role="alert">${say}</p>` : ''}
<button type="submit" class="btn k" data-focus="src:save">${S.save}</button></form>`;

/** `sources` = GET /api/sources or null; `ui` = { removing, busy, say, bad, laptopOnly, values, formSay, now }. */
export function sourcesView(sources, ui = {}) {
  const locked = Boolean(ui.laptopOnly);
  return html`<section class="id-list" aria-labelledby="view-h"><h2 id="view-h">${S.head}</h2>
${locked ? html`<p class="paste-say bad" role="alert">${S.laptop}</p>` : ''}${ui.say ? html`<p class="paste-say${ui.bad ? ' bad' : ''}" role="${ui.bad ? 'alert' : 'status'}">${ui.say}</p>` : ''}
<div class="src-cols">${!sources ? html`<p class="id-empty" role="status">${W.loading}</p>` : sources.length ? html`<ul class="rows">${sources.map((s) => html`<li class="row-src${s.enabled ? '' : ' off'}"><div class="src-text"><h3>${s.name}</h3><p class="src-url">${s.url}</p>${healthLine(s, ui.now)}</div>
${locked ? html`<p class="muted">${s.enabled ? S.on : S.off}</p>` : html`<div class="src-acts"><button type="button" class="tg${s.enabled ? ' on' : ''}" role="switch" aria-checked="${s.enabled ? 'true' : 'false'}" aria-label="${fmt(S.toggle, { name: s.name })}" data-act="toggle" data-id="${s.id}" data-focus="toggle:${s.id}"${ui.busy === s.id ? html` aria-disabled="true"` : ''}><span class="trk" aria-hidden="true"></span><span class="tg-word" aria-hidden="true">${s.enabled ? S.on : S.off}</span></button>
<button type="button" class="link" data-act="remove" data-id="${s.id}" data-focus="remove:${s.id}" aria-label="${S.remove} ${s.name}">${S.remove}</button></div>`}
${ui.removing === s.id ? html`<div class="confirm" role="group" aria-label="${fmt(S.removeAsk, { name: s.name })}"><p>${fmt(S.removeAsk, { name: s.name })}</p><button type="button" class="btn sm k" data-act="remove-yes" data-id="${s.id}" data-focus="yes:${s.id}">${S.removeYes}</button> <button type="button" class="link" data-act="remove-no" data-focus="no:${s.id}">${W.cancel}</button></div>` : ''}</li>`)}</ul>` : html`<p class="id-empty">${S.empty}</p>`}
${locked ? '' : addForm(ui.values ?? {}, ui.formSay)}</div></section>`;
}
