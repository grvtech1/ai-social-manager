// Where this recording goes, in plain sentences, said before the button that sends it (Record: Use this take; Edit: Upload; files he adds). Setting
// names are links that come back to the same screen. Pure: the truth in, markup out. No inline style.
import { html } from './html.js';
import { makeReturn } from './return-target.js';
import { linked } from '../ui/text-links.js';
import { TRUTH } from '../strings/en.record.truth.js';
import { freshLines, sendsLines, truthOf } from './send-truth.model.js';

const say = (line, back) => html`<p class="rec-hint">${linked(line, { back })}</p>`;

/** `truth` is the server's raw answer (or null: the page then says it could not check). `screen` is 'record' or 'edit'; `domId` the block's id. */
export const sendsView = ({ source, truth, id, screen = 'record', domId = 'rec-sends' }) => html`<div class="rec-sends" id="${domId}">${sendsLines(source, truthOf(truth), screen).map((line) => say(line, makeReturn({ route: screen, id })))}</div>`;

/**
 * The same for a page with little room: a long Kaggle sentence is one short line, its whole text behind "More" (what the server does is in
 * src/content/takes-job.js and recording-route.js). `back`: the place a setting's link comes back to (makeReturn).
 */
export function sendsShortView({ source, truth, back, screen = 'record', domId = 'rec-sends' }) {
  const lines = sendsLines(source, truthOf(truth), screen);
  const short = (line) => Object.entries(TRUTH.short).find(([key]) => TRUTH[key] === line)?.[1] ?? line;
  const long = lines.filter((line) => short(line) !== line);
  return html`<div class="rec-sends" id="${domId}">${lines.map((line) => say(short(line), back))}${long.length ? html`<details class="rec-more"><summary>${TRUTH.more}</summary>${long.map((line) => say(line, back))}</details>` : ''}</div>`;
}

const LEAD = /^The (sound|words|video)\b/;

/** "Edit your recording": the sound, the words and the video, one line each, what it is about in bold. */
export const freshView = ({ truth, back, domId }) => html`<div class="rec-sends" id="${domId}">${freshLines(truth).map((line) => {
  const lead = LEAD.exec(line)?.[0] ?? '';
  return html`<p class="rec-hint">${lead ? html`<b>${lead}</b>` : ''}${linked(line.slice(lead.length), { back })}</p>`;
})}</div>`;
