// The takes of each line (pure): the one in the voice shows first, the others fold away. His choices are kept by the page until the voice
// is chosen again with them.
import { html } from '../../core/html.js';
import { RISO as R } from '../../strings/en.riso-desk.js';
import { fmt } from '../../strings/en.js';

const T = R.takes;

/** takes = GET /api/riso/steps/:id/takes; choices = { unitId: seed } he made and that are not in the voice yet or still hold. */
export function takesModel(takes, choices = {}) {
  const lines = (takes ?? []).map((u, i) => {
    const want = u.takes.some((t) => t.seed === choices[u.unitId]) ? choices[u.unitId] : u.pickedSeed;
    const list = u.takes.map((t, k) => Object.freeze({
      ...t, k: k + 1, inVoice: t.seed === u.pickedSeed, chosen: t.seed === want,
    }));
    return Object.freeze({
      unitId: u.unitId, n: i + 1, text: u.text, missing: u.missing === true, changed: want !== u.pickedSeed,
      chosen: list.find((t) => t.chosen) ?? list[0] ?? null, others: Object.freeze(list.filter((t) => !t.chosen)),
    });
  });
  const changed = lines.filter((l) => l.changed).length;
  return Object.freeze({ lines: Object.freeze(lines), changed });
}

/** The choices to send: only those that name a take that is there, at most 64 (the server's limit). */
export const overridesOf = (takes, choices) => Object.fromEntries(Object.entries(choices)
  .filter(([unit, seed]) => (takes ?? []).some((u) => u.unitId === unit && u.takes.some((t) => t.seed === seed))).slice(0, 64));

function takeView(line, t, canWrite) {
  return html`<span class="rd-take${t.chosen ? ' on' : ''}">
<button type="button" class="rd-play" data-act="play" data-file="${t.file}" data-focus="play-${line.unitId}-${t.seed}" aria-label="${fmt(T.playSay, { k: t.k, n: line.n })}"><span class="rd-tri" aria-hidden="true"></span>${fmt(T.pick, { k: t.k })}</button>
${t.chosen ? html`<span class="rd-mark">${line.changed ? T.yours : T.picked}</span>`
    : canWrite ? html`<button type="button" class="rd-choose" data-act="choose" data-unit="${line.unitId}" data-seed="${t.seed}" data-focus="choose-${line.unitId}-${t.seed}" aria-label="${fmt(T.chooseSay, { k: t.k, n: line.n })}">${T.choose}</button>` : ''}
</span>`;
}

export function takesView(model, { canWrite = true, open = new Set() } = {}) {
  if (!model.lines.length) return html`<p class="rd-small">${T.none}</p>`;
  return html`<ol class="rd-lines">${model.lines.map((line) => html`<li class="rd-line${line.missing ? ' miss' : ''}${line.changed ? ' changed' : ''}">
<p class="rd-words"><span class="rd-no">${line.n}</span> ${line.text}</p>
${line.missing ? html`<p class="rd-bad">${T.missing}</p>` : ''}
<div class="rd-tks">${line.chosen ? takeView(line, line.chosen, canWrite) : ''}
${line.others.length ? html`<button type="button" class="rd-more" data-act="others" data-unit="${line.unitId}" data-focus="others-${line.unitId}" aria-expanded="${open.has(line.unitId) ? 'true' : 'false'}">${open.has(line.unitId) ? T.close : `${T.open} (${line.others.length})`}</button>` : ''}</div>
${open.has(line.unitId) ? html`<div class="rd-tks others">${line.others.map((t) => html`<div class="rd-other">${takeView(line, t, canWrite)}<span class="rd-heard">${fmt(T.heard, { text: t.heard })}</span></div>`)}</div>` : ''}
</li>`)}</ol>`;
}
