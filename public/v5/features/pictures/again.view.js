// "Write it again" as markup: the question that stands before it (this post is set aside for good), his words for the AI, and another look if he wants one.
// Pure: the open question and what he filled in, markup out; no style attributes. The slot #pic-again-more is written alone when the looks are read, so the
// box he types in is never touched.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { MAKE } from '../../strings/en.pictures-make.js';
import { AUTO, looksView } from './looks.view.js';
import { lookName, otherLooks } from './again.model.js';
import { aiLine, NOTE_MAX } from './new.model.js';

const A = MAKE.again;
const L = MAKE.look;

/** The look and who writes it. Until the looks are read only the look it has is named. */
export function againMoreView(ask, again) {
  const name = lookName(ask, again.options);
  const same = { id: 'same', name: L.same, help: fmt(L.sameHelp, { name }), src: again.options?.looks.find((l) => l.id === ask.template)?.src ?? null, mark: '=' };
  const look = again.looksOpen && again.options
    ? html`<fieldset class="pic-looks"><legend class="pic-lab">${L.title}</legend>${looksView({ looks: otherLooks(ask, again.options), picked: again.look, first: [same, AUTO], name: 'pic-again-look' })}</fieldset>`
    : html`<p><b>${L.same}:</b> ${name}. <button type="button" class="link pic-inline" data-pic="looks" data-focus="again-looks">${A.looks}</button></p>`;
  return html`${look}${again.options ? html`<p class="muted pic-help">${aiLine(again.options)}</p>` : ''}`;
}

export function againAskView(ask, again) {
  return html`<dialog class="pic-dlg pic-dlg-again" id="pic-dialog" role="alertdialog" aria-labelledby="pic-dt" aria-describedby="pic-db"><h2 id="pic-dt">${A.title}</h2>
<p id="pic-db">${ask.words ? A.body : A.bodyEmpty}${ask.approved ? html` ${A.approved}` : ''}</p>
<label class="pic-lab" for="pic-again">${A.label}</label><textarea class="pic-in pic-reason" id="pic-again" rows="3" maxlength="${NOTE_MAX}" aria-describedby="pic-again-help">${again.text}</textarea><p class="muted pic-help" id="pic-again-help">${A.help}</p>
<div id="pic-again-more">${againMoreView(ask, again)}</div>
<div class="pic-dlg-acts"><button type="button" class="btn" data-pic="cancel" data-focus="cancel">${ask.words ? A.keep : A.no}</button><button type="button" class="btn k" data-pic="confirm" data-focus="confirm">${A.yes}</button></div></dialog>`;
}
