// UI3 "Before the voice is made", point 3: one box for what he wants changed, in his own words, and what became of it under the box. Pure.
// ui = { say: { text, sent, error }, busy, id }; answer = say.model.js sayOf, or null; reader = readerOf.
import { html } from '../../core/html.js';
import { SAY } from '../../strings/en.plan-watch.js';

const LETTERS = 400; // the route's own limit

function answerView(answer, ui) {
  if (ui.say.error) return html`<p class="pw-told bad">${ui.say.error}</p>`;
  if (!answer || !(ui.say.sent || answer.state === 'busy')) return ''; // an answer from another day says nothing now
  const more = answer.edit ? html` <a class="tlink" href="#/edit/${encodeURIComponent(ui.id)}">${SAY.edit}</a>` : answer.jobs ? html` <a class="tlink" href="#/settings/operations?field=jobs">${SAY.jobs}</a>` : '';
  return html`<p class="pw-told ${answer.state}">${answer.text}${more}</p>${answer.quote ? html`<p class="pw-quote">${answer.quote}</p>` : ''}`;
}

/** The box; nothing where the plan cannot be changed, except while his order is being carried out. */
export function sayView(model, ui, answer, reader = 'none') {
  const atWork = answer?.state === 'busy';
  if (!model.tools.on && !atWork) return null;
  const off = ui.busy || atWork;
  return html`<section class="pw-say" aria-labelledby="pw-say-h"><h3 id="pw-say-h"><label for="pw-say-t">${SAY.title}</label></h3>
<div class="pw-line"><textarea id="pw-say-t" rows="2" maxlength="${LETTERS}" data-say data-focus="say" placeholder="${SAY.example}"${atWork ? '' : html` aria-describedby="pw-say-w"`}${off ? html` readonly` : ''}>${atWork ? answer.order : ui.say.text}</textarea><button type="button" class="btn sm" data-saysend data-focus="saysend"${off ? html` aria-disabled="true"` : ''}>${SAY.send}</button></div>
${answerView(answer, ui)}${atWork ? '' : html`<p class="pw-help" id="pw-say-w">${model.state === 'approved' ? html`<b>${SAY.okEnds}</b> ` : ''}${SAY.what} ${SAY.reads[reader]}</p>`}</section>`;
}
