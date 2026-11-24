// R5 P5a: one suggested change as a card (a list item): a tick box with its words, the plain reason, the diff lines, the words
// that go and come, the voice flag, a "no longer fits" note and Play old. Every value is escaped by the html helper (or is a
// number the model checked), so nothing from the server can become markup.
import { html, raw } from '../lib.js';
import { EDITOR_SUGGEST as S } from '../strings.js';

// Each run of words is its own bidi island: a right-to-left override inside a word cannot reverse the tags or the text around it.
const isolate = (words) => html`<bdi>${words.join(' ')}</bdi>`;

/** Words as plain text, with a run of removed words and a run of added words each named ("removed:", "added:") as well as styled; `more` words cut off are counted at the end. */
export function wordRuns(words, more = 0) {
  const runs = words.reduce((all, w) => {
    const last = all.at(-1);
    return last && last.op === w.op ? [...all.slice(0, -1), { op: w.op, words: [...last.words, w.text] }] : [...all, { op: w.op, words: [w.text] }];
  }, []);
  const shown = runs.map((run) => {
    if (run.op === 'removed') return html`<span class="sg-run"><span class="sg-tag">${S.removedWord}</span> <del class="sg-del">${isolate(run.words)}</del></span> `;
    if (run.op === 'added') return html`<span class="sg-run"><span class="sg-tag">${S.addedWord}</span> <ins class="sg-ins">${isolate(run.words)}</ins></span> `;
    return html`${isolate(run.words)} `;
  });
  return more > 0 ? [...shown, html`<span class="sg-tag">${S.moreWords.replace('{n}', () => String(more))}</span>`] : shown;
}

/** `card` is a card of editor-suggest-model; `checked` keeps a tick across a redraw; `fit` is the "no longer fits" reason, if any. */
export function cardHtml(card, { checked = false, fit = '', canPlay = false } = {}) {
  const n = card.index;
  // the tick box is named by its label and described by what the change does: the reason, the lines, and the words that go and come
  const described = [card.lines.length ? `sg-lines-${n}` : '', card.words.length ? `sg-words-${n}` : '', `sg-why-${n}`].filter(Boolean).join(' ');
  return html`<li class="sg-card" data-sg-card="${n}">
    <label class="sg-pick" for="sg-pick-${n}">
      <input type="checkbox" id="sg-pick-${n}" data-sg-pick value="${n}" aria-describedby="${described}" ${checked ? raw('checked') : ''}>
      <span class="sg-kind">${card.kindLabel}</span>
      <span class="sg-card-title">${card.title}</span>
    </label>
    ${card.lines.length ? html`<ul class="sg-lines" id="sg-lines-${n}">${card.lines.map((line) => html`<li>${line}</li>`)}</ul>` : ''}
    ${card.words.length ? html`<p class="sg-words" id="sg-words-${n}">${wordRuns(card.words, card.moreWords)}</p>` : ''}
    <p class="sg-why" id="sg-why-${n}"><strong>${S.whyLabel}</strong> ${card.why}</p>
    ${card.flags.map((flag) => html`<p class="sg-flag">${flag}</p>`)}
    ${fit ? html`<p class="sg-fit" data-sg-fit><strong>${S.noLongerFits}</strong> ${fit}</p>` : ''}
    ${canPlay && card.oldRange ? html`<div class="sg-actions"><button type="button" class="btn sm" data-sg-play="${n}" aria-label="${S.playOld}: ${card.title}">${S.playOld}</button></div>` : ''}
  </li>`;
}
