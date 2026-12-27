// What the app learned: the page's frame and what a part shows while it reads or when it cannot. Pure html.
// Three questions are open (what to do next, the rules, his own questions); every other part is one folded line with its answer.
import { html } from '../../core/html.js';
import { LEARN as L } from '../../strings/en.learned.js';
import { fill } from './age.js';

export const OPEN = Object.freeze(['lead', 'rules', 'ask']);
export const FOLDS = Object.freeze(['why', 'speak', 'tries', 'diary', 'judges', 'steer', 'outside', 'bring']);

const TITLES = Object.freeze({
  why: L.why.heading, speak: L.speak.heading, tries: L.tries.heading, diary: L.diary.heading,
  judges: L.judges.heading, steer: L.steer.heading, outside: L.outside.heading, bring: L.bring.heading,
});
/** What a line says before its part was read; two of them say the same whatever is read. */
const FIRST = Object.freeze({ judges: L.folds.judges, bring: L.folds.bring });

const section = (name) => html`<section data-part="${name}" tabindex="-1">${name === 'lead' ? html`<p>${L.loading}</p>` : ''}</section>`;

const line = (name) => html`<details class="learn-line" data-line="${name}">
  <summary data-focus="line-${name}"><h2>${TITLES[name]}</h2> <span class="learn-answer" data-answer="${name}">${FIRST[name] ?? L.folds.reading}</span></summary>
  ${section(name)}</details>`;

export function pageView() {
  return html`<div class="wrap learned">
    <a class="tlink" href="#/results">${L.back}</a>
    <h1>${L.title}</h1>
    <div class="learn-book">${OPEN.map(section)}</div>
    <div class="learn-book learn-folds">${FOLDS.map(line)}</div>
    <p class="learn-said" role="status" data-said></p>
    <p class="sr" role="status" data-announce></p></div>`;
}

export const partError = (why, part) => html`<p class="learn-error" role="alert">${fill(L.loadFailed, { why })}</p>
  <button type="button" class="btn" data-act="retry" data-id="${part}" data-retry>${L.retry}</button>`;
