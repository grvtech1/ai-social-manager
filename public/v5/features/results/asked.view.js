// Results, "What people asked": each question on its own slip, with the one press that makes it a video idea. Pure.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { ASKED } from '../../strings/en.results-draw.js';
import { askedModel, NEWEST, SHOWN } from './asked.model.js';
import { lang } from './draw.view.js';

const names = STRINGS.post.platform;
const calendar = html`<a class="ra-link" href="#/calendar">${ASKED.calendar}</a>`;

/** What stands under one question. state = undefined, 'saving', 'saved', { failed: why } or 'unknown'. */
export function actView(question, state) {
  if (state === 'saved') return html`<p class="ra-done">${ASKED.saved}</p>${calendar}`;
  if (question.saved) return html`<p class="ra-done">${ASKED.had}</p>${calendar}`;
  const busy = state === 'saving';
  const said = state === 'unknown' ? ASKED.unknown : state?.failed ? fmt(ASKED.failed, { why: state.failed }) : '';
  return html`<button type="button" class="btn" data-ra-make="${question.id}"${busy ? html` aria-disabled="true" aria-busy="true"` : ''}>${busy ? ASKED.saving : ASKED.make}<span class="sr">: ${question.text}</span></button>
    ${said ? html`<p class="ra-bad">${said}</p>` : ''}${state === 'unknown' ? calendar : ''}`;
}

const itemView = (q, state, hidden) => html`<li class="ra-item"${hidden ? html` hidden` : ''}>
  <p class="ra-q"${lang(q.text)}>${q.text}</p>
  ${names[q.platform] ? html`<small class="res-name res-${q.platform}">${names[q.platform]}</small>` : ''}
  <div class="ra-act" data-ra-act="${q.id}">${actView(q, state)}</div></li>`;

export function askedSection(list) {
  const questions = askedModel(list);
  const rest = questions ? Math.max(0, questions.length - SHOWN) : 0;
  return html`<section class="ra" aria-labelledby="ra-title"><h2 id="ra-title">${ASKED.title}</h2>
    ${questions === null ? html`<p class="res-note">${ASKED.unread}</p><a class="ra-link" href="#/comments">${ASKED.comments}</a>`
      : !questions.length ? html`<p class="res-note">${ASKED.none}</p>`
        : html`<p class="res-note">${ASKED.note}</p>
          <ul class="ra-list">${questions.map((q, i) => itemView(q, undefined, i >= SHOWN))}</ul>
          ${rest ? html`<button type="button" class="btn" data-ra-more>${rest === 1 ? ASKED.moreOne : fmt(ASKED.more, { n: rest })}</button>` : ''}
          ${list.length >= NEWEST ? html`<p class="res-note">${fmt(ASKED.newest, { n: NEWEST })} <a class="ra-link" href="#/comments">${ASKED.comments}</a></p>` : ''}`}
    <p class="sr" role="status" id="ra-said"></p></section>`;
}
