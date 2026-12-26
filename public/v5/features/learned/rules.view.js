// What the app learned: rules with their on / off, the diary by week, "how you judge" and what the plan is steered by. Pure html.
import { html } from '../../core/html.js';
import { LEARN as L } from '../../strings/en.learned.js';
import { fill } from './age.js';
import { stamp } from './why.view.js';

const T = L.rules;
const SHOWN_WEEKS = 4;
const SHOWN_SUGGESTED = 3;

const press = (act, key, label, main = false) => html`<button type="button" class="${main ? 'btn k' : 'btn'}" data-act="${act}" data-id="${key}" data-focus="${act}-${key}">${label}<span class="sr">: ${T.text[key] ?? key}</span></button>`;

const BUTTONS = Object.freeze({
  confirmed: (key) => press('rule-off', key, T.turnOff),
  candidate: (key) => html`${press('rule-on', key, T.turnOn, true)} ${press('rule-drop', key, T.notWanted)}`,
  refuted: (key) => press('rule-on', key, T.again),
  expired: (key) => press('rule-on', key, T.turnOn),
});

const rule = (r) => html`<li class="learn-entry">
  <p><b>${r.text}</b></p>
  <p class="learn-effect">${r.effect}</p>
  <p class="learn-note">${r.from} ${r.since}</p>
  <div class="learn-acts">${BUTTONS[r.status](r.key)}</div></li>`;

const list = (items) => html`<ul>${items.map(rule)}</ul>`;
const fold = (id, title, items) => (items.length
  ? html`<details class="learn-fold" data-fold="${id}"><summary data-focus="fold-${id}">${title} (${items.length})</summary>${list(items)}</details>` : '');

export function rulesView(m) {
  return html`<h2>${T.heading}</h2><p class="learn-note">${T.note}</p>
    ${m.total ? html`
      <h3 class="learn-sub">${T.on}</h3>${m.on.length ? list(m.on) : html`<p>${T.noneOn}</p>`}
      ${m.suggested.length ? html`<h3 class="learn-sub">${T.suggested}</h3>${list(m.suggested.slice(0, SHOWN_SUGGESTED))}
        ${fold('more', T.moreSuggested, m.suggested.slice(SHOWN_SUGGESTED))}` : ''}
      ${fold('off', T.off, m.off)}${fold('expired', T.expired, m.expired)}` : html`<p>${T.none}</p>`}
    ${m.canSeed ? html`<p class="learn-note">${T.seedNote}</p><button type="button" class="btn" data-act="rule-seed" data-focus="rule-seed">${T.seed}</button>` : ''}`;
}

const day = (d) => html`<li class="learn-entry"><div class="learn-head"><h4>${d.title}</h4>${stamp(d.stamp)}</div>
  <p>${d.text}</p><p class="learn-note">${d.day}</p></li>`;
const week = (w) => html`<h3 class="learn-sub">${fill(L.diary.week, { day: w.week })}</h3><ul>${w.items.map(day)}</ul>`;

export function diaryView(weeks) {
  const older = weeks.slice(SHOWN_WEEKS);
  return html`<h2>${L.diary.heading}</h2><p class="learn-note">${L.diary.note}</p>
    ${weeks.length ? weeks.slice(0, SHOWN_WEEKS).map(week) : html`<p>${L.diary.none}</p>`}
    ${older.length ? html`<details class="learn-fold"><summary data-focus="fold-weeks">${fill(L.diary.older, { n: older.length })}</summary>${older.map(week)}</details>` : ''}`;
}

export function judgesBody(m) {
  const part = (title, lines) => html`<h3 class="learn-sub">${title}</h3>${lines.length
    ? html`<ul class="learn-lines">${lines.map((line) => html`<li><p>${line}</p></li>`)}</ul>` : html`<p>${L.judges.none}</p>`}`;
  return html`${part(L.judges.ticks, m.ticks)}${part(L.judges.notes, m.notes)}${part(L.judges.choices, m.choices)}`;
}

/** A fold that reads only when it is opened (the server writes its page to disk at every read). */
export function judgesView() {
  return html`<details class="learn-fold" data-judges><summary data-focus="judges"><h2>${L.judges.heading}</h2></summary>
    <p class="learn-note">${L.judges.note}</p><div data-judges-body><p>${L.loading}</p></div></details>`;
}

export function steerView(m) {
  return html`<h2>${L.steer.heading}</h2>
    ${m.lines.length ? html`<ul class="learn-lines">${m.lines.map((line) => html`<li><p>${line}</p></li>`)}</ul><p class="learn-note">${m.basis}</p>` : html`<p>${L.steer.none}</p>`}
    <button type="button" class="btn" data-act="steer-again" data-focus="steer-again">${L.steer.again}</button>`;
}
