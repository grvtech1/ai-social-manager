// Results: the "Add the numbers" fold under a comparison. One fold per post that still misses numbers at the chosen age.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { isHinglish } from '../../../v2/features/stats/best-of.js';

const T = STRINGS.results.same.add;
const lang = title => isHinglish(title) ? html` lang="hi-Latn"` : '';

export const draftKey = (plan) => `${plan.postId}:${plan.hours}`;

function box({ side, name, label, value, error, hint }) {
  const id = `res-add-${side}-${name}`;
  return html`<label>${label}<input type="text" inputmode="decimal" autocomplete="off" name="${name}" value="${value}"
      ${error ? html`aria-invalid="true" aria-describedby="${id}-err"` : html`${hint ? html`aria-describedby="${id}-hint"` : ''}`}>
    ${hint ? html`<small id="${id}-hint">${hint}</small>` : ''}${error ? html`<small class="res-err" id="${id}-err">${error}</small>` : ''}</label>`;
}

/** `side`: 'a' or 'b'. `draft`: what was typed and what was wrong with it, or undefined before anything was typed. */
export function addNumbersView(plan, { side, title, draft }) {
  const errorOf = field => draft?.errors.find(e => e.field === field)?.message;
  const formError = errorOf('form');
  return html`<details class="res-add"${draft ? html` open` : ''}>
    <summary><b>${fmt(T.summary, { what: plan.fields.map(f => f.short).join(T.and) })}</b><small${lang(title)}>${fmt(T.for, { title })}</small></summary>
    <form data-add="${side}" data-post="${plan.postId}" novalidate>
      <p class="res-note">${T.help}</p>
      ${draft?.message ? html`<p class="res-err" role="alert" tabindex="-1">${draft.message}</p>` : ''}
      ${formError ? html`<p class="res-err" role="alert" tabindex="-1">${formError}</p>` : ''}
      ${plan.fields.map(f => box({ side, name: f.name, label: f.label, value: draft?.values?.[f.name] ?? '', error: errorOf(f.name) }))}
      ${plan.needsAge ? box({ side, name: 'readingAgeHours', label: T.ageLabel, value: draft?.readingAgeHours ?? '', error: errorOf('readingAgeHours'),
        hint: fmt(T.ageHelp, { from: plan.window[0], to: plan.window[1] }) }) : ''}
      <button type="submit" class="btn k">${T.save}</button>
    </form></details>`;
}
