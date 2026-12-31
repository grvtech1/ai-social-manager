// What the app learned: rules with their on / off, the diary by week, "how you judge" and what the plan is steered by. Pure html.
import { html } from '../../core/html.js';
import { LEARN as L } from '../../strings/en.learned.js';
import { fill } from './age.js';
import { stamp } from './why.view.js';

const T = L.rules;
const SHOWN_WEEKS = 4;
const SHOWN_SUGGESTED = 3;

// `rev` goes with a yes: the server refuses it when the numbers behind the suggestion are no longer the ones shown here.
const press = (act, key, label, rev = '') => html`<button type="button" class="btn" data-act="${act}" data-id="${key}" data-rev="${rev}" data-focus="${act}-${key}">${label}<span class="sr">: ${T.text[key] ?? key}</span></button>`;

const BUTTONS = Object.freeze({
  confirmed: (key) => press('rule-off', key, T.turnOff),
  candidate: (key, rev) => html`${press('rule-on', key, T.yes, rev)} ${press('rule-drop', key, T.no)}`,
  refuted: (key, rev) => press('rule-on', key, T.again, rev),
  expired: (key, rev) => press('rule-on', key, T.turnOn, rev),
});

/** One rule: the sentence, under it one line (what it rests on and what it changes), its buttons beside it. */
const rule = (r) => html`<li class="learn-rule">
  <div><h3>${r.text}</h3><p class="learn-note">${r.gone} ${r.status === 'confirmed' ? '' : r.from} ${r.effect} ${r.since}</p></div>
  <div class="learn-acts">${BUTTONS[r.status](r.key, r.rev)}</div></li>`;

const list = (items) => html`<ul class="learn-rules">${items.map(rule)}</ul>`;
const fold = (id, title, items) => (items.length
  ? html`<details class="learn-fold" data-fold="${id}"><summary data-focus="fold-${id}">${title}</summary>${list(items)}</details>` : '');
const counted = (title, items) => `${title} (${items.length})`;

/** The head of the part says how many wait for his yes. */
const waiting = (n) => (n === 0 ? T.noWaiting : n === 1 ? T.waitingOne : fill(T.waiting, { n }));

export function rulesView(m) {
  const rest = m.suggested.slice(SHOWN_SUGGESTED);
  return html`<h2>${waiting(m.suggested.length)}</h2>
    ${m.total ? html`
      ${m.suggested.length ? html`<p class="learn-note">${T.note}</p>${list(m.suggested.slice(0, SHOWN_SUGGESTED))}
        ${fold('more', counted(T.moreSuggested, rest), rest)}` : ''}
      ${m.on.length ? fold('on', fill(T.inUse, { n: m.on.length }), m.on) : html`<p>${T.noneOn}</p>`}
      ${fold('off', counted(T.off, m.off), m.off)}${fold('expired', counted(T.expired, m.expired), m.expired)}` : html`<p>${T.none}</p>`}
    ${m.canSeed ? html`<p class="learn-note">${T.seedNote}</p><button type="button" class="btn" data-act="rule-seed" data-focus="rule-seed">${T.seed}</button>` : ''}`;
}

const day = (d) => html`<li class="learn-entry"><div class="learn-head"><h4>${d.title}</h4>${stamp(d.stamp)}</div>
  <p>${d.text}</p><p class="learn-note">${d.day}</p></li>`;
const week = (w) => html`<h3 class="learn-sub">${fill(L.diary.week, { day: w.week })}</h3><ul>${w.items.map(day)}</ul>`;

export function diaryView(weeks) {
  const older = weeks.slice(SHOWN_WEEKS);
  return html`<p class="learn-note">${L.diary.note}</p>
    ${weeks.length ? weeks.slice(0, SHOWN_WEEKS).map(week) : html`<p>${L.diary.none}</p>`}
    ${older.length ? html`<details class="learn-fold"><summary data-focus="fold-weeks">${fill(L.diary.older, { n: older.length })}</summary>${older.map(week)}</details>` : ''}`;
}

export function judgesBody(m) {
  const part = (title, lines) => html`<h3 class="learn-sub">${title}</h3>${lines.length
    ? html`<ul class="learn-lines">${lines.map((line) => html`<li><p>${line}</p></li>`)}</ul>` : html`<p>${L.judges.none}</p>`}`;
  return html`${part(L.judges.ticks, m.ticks)}${part(L.judges.notes, m.notes)}${part(L.judges.choices, m.choices)}`;
}

/** Its body is read only when the line is first opened (the server writes its page to disk at every read). */
export const judgesView = () => html`<p class="learn-note">${L.judges.note}</p><div data-judges-body><p>${L.loading}</p></div>`;

export function steerView(m) {
  return html`${m.lines.length ? html`<ul class="learn-lines">${m.lines.map((line) => html`<li><p>${line}</p></li>`)}</ul><p class="learn-note">${m.basis}</p>` : html`<p>${L.steer.none}</p>`}
    <button type="button" class="btn" data-act="steer-again" data-focus="steer-again">${L.steer.again}</button>`;
}
