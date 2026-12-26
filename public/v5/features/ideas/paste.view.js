// App v5 Ideas: the "Paste a link" strip: a link in, the app reads it, shows what it found, and it can become a video. Pure.
import { html } from '../../core/html.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { actionsView, mastheadOf, stampOf, warningsView } from './cutting.view.js';
import { storyHref } from './words.js';

const P = W.paste;

const foundView = (s, ui) => html`<div class="paste-found" role="group" aria-label="${P.found}"><p class="paste-say">${P.found}</p>
<div class="cut-top">${mastheadOf(s)}${stampOf(s)}</div>
<h3 class="cut-h"><a href="${storyHref(s.id)}" data-focus="found:${s.id}">${s.title}</a></h3>
${s.what.map((line) => html`<p class="cut-what">${line}</p>`)}
${warningsView(s)}${actionsView(s, ui, { prefix: 'found' })}</div>`;

/** `paste` = { url, official, title, summary, needWords, busy, say, bad, found }. What he typed stays in the boxes. */
export function pasteView(paste = {}, ui = {}) {
  const { url = '', official = false, title = '', summary = '', needWords = false, busy = false, say = '', bad = false, found = null } = paste;
  return html`<section class="id-paste" aria-labelledby="paste-h"><h2 id="paste-h">${P.head}</h2>
<form data-form="paste" novalidate>
<label class="f wide"><span>${P.label}</span><input class="in" type="url" name="url" maxlength="500" placeholder="${P.placeholder}" value="${url}" data-focus="paste:url" autocomplete="off"></label>
${needWords ? html`<label class="f wide"><span>${P.titleLabel}</span><input class="in" name="title" maxlength="300" value="${title}" data-focus="paste:title"></label>
<label class="f wide"><span>${P.summaryLabel}</span><textarea class="in" name="summary" rows="2" maxlength="3000" data-focus="paste:summary">${summary}</textarea></label>` : ''}
<label class="f tick"><input type="checkbox" name="official" data-focus="paste:official"${official ? html` checked` : ''}> <span>${P.official}</span></label>
<button type="submit" class="btn k" data-focus="paste:go"${busy ? html` aria-busy="true" aria-disabled="true"` : ''}>${busy ? P.reading : P.read}</button>
</form>
${say ? html`<p class="paste-say${bad ? ' bad' : ''}" role="${bad ? 'alert' : 'status'}">${say}</p>` : ''}
${found ? foundView(found, ui) : ''}</section>`;
}
