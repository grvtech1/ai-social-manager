// The sheet to print for a recording (GET /api/content/:id/recording-card): the check before he starts, then each line with
// how to say it, the figures to keep, what the viewer sees then and the seconds. Pure. Shown only on paper (record-before.css).
import { cueParts } from '../../../v2/features/record/record.model.js';
import { fmt } from '../../strings/en.js';
import { SHEET } from '../../strings/en.record-before.js';
import { html } from '../../core/html.js';

const own = (table, key) => (Object.hasOwn(table, key) ? table[key] : '');

const said = (cue) => cueParts(cue).map((p) => (p.pause
  ? html`<span class="rec-card-pause">${p.pause === 'long' ? '//' : '/'}</span> `
  : p.stress ? html`<u>${p.word}</u> ` : html`${p.word} `));

function shot(s, fbNeeded) {
  const how = [own(SHEET.energy, s.energy), own(SHEET.pace, s.pace), s.tone].filter(Boolean).join(', ');
  return html`<li><p class="rec-card-head"><b>${fmt(SHEET.line, { n: s.n })}</b> <span>${how}</span> <span class="rec-card-time">${fmt(SHEET.seconds, { s: Math.round(s.seconds) })}</span></p>
<p class="rec-card-line">${said(s.cue)}</p>
${s.facts?.length ? html`<p><b>${SHEET.exact}</b> ${s.facts.join(', ')}</p>` : ''}
${s.quote ? html`<p><b>${fmt(SHEET.source, { publisher: s.quote.publisher })}</b> “${s.quote.text}”</p>` : ''}
${s.unproven?.length ? html`<p><b>${SHEET.unproven}</b> ${s.unproven.join(', ')}</p>` : ''}
<p><b>${SHEET.sees}</b> ${s.screen}${fbNeeded && s.inFbCut ? html` · ${SHEET.fb}` : ''}</p></li>`;
}

/** The short list, in the words of this screen; "say exactly" only when some line has something to keep. */
function checks(card) {
  const exact = card.shots.some((s) => s.exact || s.facts?.length);
  return (card.checklist ?? []).filter((c) => c.id !== 'exact' || exact).map((c) => own(SHEET.checklist, c.id) || c.text);
}

export function cardView(card) {
  if (!card?.shots?.length) return '';
  return String(html`<h1>${card.title}</h1><p>${fmt(SHEET.total, { n: card.shots.length, s: card.seconds })}</p>
<h2>${SHEET.first}</h2><ul class="rec-card-checks">${checks(card).map((text) => html`<li>${text}</li>`)}</ul>
<p class="rec-card-how">${SHEET.how}</p>
<ol class="rec-card-lines">${card.shots.map((s) => shot(s, card.fbCut?.needed))}</ol>`);
}
