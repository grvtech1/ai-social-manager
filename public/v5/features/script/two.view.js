// UI3, Script screen: "Two new scripts": one row until he opens it, then who is asked and what it costs, and then three sheets side by side: the script he
// has and the new ones, with the lines and words they share told apart. The names of the AIs stay hidden until he picks. Pure: state + ui.two
// (two.model.js TWO_QUIET) in, markup out; every value is escaped by core/html.js. Styles: css/script-tries.css.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { AIS as A, TWO as T } from '../../strings/en.script-tries.js';
import { planWords, whyNot } from './compare.model.js';
import { keyOf, mayCompare, sheetsOf, twoQuestion, TWO_QUIET } from './two.model.js';
import { whenText } from './versions.model.js';
import { partsView } from './versions.view.js';
import { confirmView } from './confirm.view.js';

const off = (on) => (on ? html` disabled` : '');
const button = (act, label, { cls = 'btn', busy = false } = {}) => html`<button type="button" class="${cls}" data-two="${act}"${off(busy)}>${label}</button>`;

function readyView(two) {
  const { who, n, cost } = planWords(two.plan, T.sent);
  const first = two.plan.extraCalls ? fmt(T.first, { n: two.plan.extraCalls }) : '';
  return html`<p>${fmt(T.who, { who })}</p><p class="ways-cost">${cost}${first}</p><div class="acts">${button('ask', fmt(T.start, { n }), { cls: 'btn k' })}</div>`;
}

const mineView = (state, mine) => html`<article class="two-sheet mine" aria-labelledby="two-mine"><h4 id="two-mine">${T.mine}</h4><p class="two-size">${mine.size}</p><ol class="oldv-lines"${state.lang ? html` lang="${state.lang}"` : ''}>${mine.lines.map((l) => html`<li>${l}</li>`)}</ol></article>`;

function newView(state, two, sheet) {
  const head = html`<h4 id="two-${sheet.label}">${fmt(T.one, { n: sheet.n })}</h4>`;
  if (sheet.error) return html`<article class="two-sheet" aria-labelledby="two-${sheet.label}">${head}<p class="ways-gap">${sheet.error}</p></article>`;
  return html`<article class="two-sheet" aria-labelledby="two-${sheet.label}">${head}<p class="two-size">${sheet.size}</p>${sheet.name ? html`<p class="two-name">${sheet.name}</p>` : ''}
${sheet.facts ? html`<div class="ways-fact"><b>${T.facts}</b><p>${sheet.facts}</p></div>` : ''}<ol class="oldv-lines"${state.lang ? html` lang="${state.lang}"` : ''}>${sheet.lines.map((l) => html`<li class="${l.kind}">${partsView(l.parts)}</li>`)}</ol>
${sheet.notes.map((n) => html`<p class="ways-gap">${n}</p>`)}${two.take === sheet.label ? confirmView({ ...twoQuestion(state, sheet.n), attr: 'two', hold: true, off: two.busy })
    : html`<button type="button" class="btn" data-two-take="${sheet.label}" aria-label="${fmt(T.takeAria, { n: sheet.n })}"${off(two.busy)}>${T.take}</button>`}</article>`;
}

function resultsView(state, two) {
  const { mine, news } = sheetsOf(two.run, state);
  const key = keyOf(news);
  const when = whenText(two.run.createdAt);
  return html`<p class="ways-key">${when ? fmt(T.written, { when }) : ''}${key.allNew ? ` ${T.allNew}` : ''}${key.same ? html` ${T.same}` : ''}${key.near ? html` <mark>${T.near}</mark>` : ''}</p>
<div class="two-sheets">${mineView(state, mine)}${news.map((sheet) => newView(state, two, sheet))}</div>${two.busy ? html`<p class="say" role="status">${T.busy}</p>` : ''}
<div class="acts">${button('none', T.none, { busy: two.busy })}${button('more', T.more, { busy: two.busy })}</div>`;
}

const PHASES = Object.freeze({
  loading: () => html`<p class="say" role="status">${A.loading}</p>`,
  cannot: (s, two) => html`<ul class="ways-why">${whyNot(two.plan).map((t) => html`<li>${t}</li>`)}</ul><p><a class="link" href="#/settings/ai">${A.settings}</a></p>`,
  ready: (s, two) => readyView(two),
  writing: () => html`<p class="ways-busy" role="status">${A.writing}</p>`,
  results: resultsView,
  slow: () => html`<p class="say" role="status">${A.slow}</p><div class="acts">${button('again', A.lookAgain)}</div>`,
  failed: (s, two) => html`${two.error ? '' : html`<p class="say bad" role="alert">${A.failed}</p>`}<div class="acts">${button('again', A.tryAgain)}</div>`,
  laptop: () => html`<p class="say">${STRINGS.script.laptop}</p>`,
});

/** Nothing on a video whose script can no longer be replaced. under: what stands under the message ("What was wrong?"). */
export function twoView(state, two = TWO_QUIET, { under = '' } = {}) {
  if (!mayCompare(state)) return '';
  const open = two.phase !== '';
  return html`<section class="two${open ? ' open' : ''}" aria-labelledby="two-title"><div class="two-page"><div class="two-top"><div><h3 id="two-title">${T.title}</h3><p>${T.why}</p></div>${open ? button('close', T.close, { busy: two.busy }) : button('open', T.open)}</div>
${two.message ? html`<p class="say" role="status" aria-live="polite">${two.message}</p>` : ''}${under}</div>${open ? html`<div class="two-in" role="group" aria-labelledby="two-title" tabindex="-1" data-hold="twop">${two.error ? html`<p class="say bad" role="alert">${two.error}</p>` : ''}${PHASES[two.phase]?.(state, two) ?? ''}</div>` : ''}</section>`;
}
