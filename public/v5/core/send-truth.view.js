// Where this recording goes, in plain sentences, said before the button that sends it (Record: Use this take; Edit: Upload). Setting names are links
// that come back to the same screen. Pure: the truth in, markup out. No inline style.
import { html } from './html.js';
import { makeReturn } from './return-target.js';
import { linked } from '../ui/text-links.js';
import { truthOf, sendsLines } from './send-truth.model.js';

/** `truth` is the server's raw answer (or null: the page then says it could not check). `screen` is 'record' or 'edit'; `domId` the block's id. */
export const sendsView = ({ source, truth, id, screen = 'record', domId = 'rec-sends' }) => html`<div class="rec-sends" id="${domId}">${sendsLines(source, truthOf(truth), screen).map((line) => html`<p class="rec-hint">${linked(line, { back: makeReturn({ route: screen, id }) })}</p>`)}</div>`;
