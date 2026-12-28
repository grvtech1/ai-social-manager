// UI3: the ways into "Edit your recording" from Home and Videos, in one set of words. Pure.
import { html } from '../../core/html.js';
import { ADD as A } from '../../strings/en.add.js';

const HREF = '#/recording';

/** One short line: at the topic box of Home, and in Home's box of scripts to record. */
export const filmedLine = html`<p class="filmed-line">${A.filmed} <a class="link" href="${HREF}" data-focus="filmed">${A.page.title}</a></p>`;

/** Home: with no video yet it stands beside the topic box as its equal, later it is the line under the box. */
export const filmedView = (first) => (first
  ? html`<section class="filmed" aria-labelledby="filmed-h"><h2 id="filmed-h">${A.filmed}</h2><p>${A.filmedWhat}</p>${filmedButton}</section>`
  : filmedLine);

export const filmedButton = html`<a class="btn" href="${HREF}" data-focus="filmed">${A.page.title}</a>`;
