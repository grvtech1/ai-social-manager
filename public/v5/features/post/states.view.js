// App v5 W3.2 S3: the "Your posts" panel of the Post screen. Pure: model in, markup out (core/html.js escapes every value).
import { html } from '../../core/html.js';
import { linked } from '../../ui/text-links.js';
import { icon } from '../../ui/icons.js';
import { STRINGS } from '../../strings/en.js';
import { LOGO } from './post.view.js';

const S = STRINGS.postStates;

/** One row per platform: logo, name, what to do, and the state in one word. '' when the video has no post to show. */
export function statesView(entries) {
  if (!entries.length) return '';
  const rows = entries.map((e) => html`<div class="pl"><span class="lg lg-${e.key}">${icon(LOGO[e.key])}</span><div><b>${e.name}</b><span class="d">${linked(e.todo)}</span></div><div class="rt"><span class="chip ${e.tone}">${e.word}</span></div></div>`);
  return html`<section class="box pstates" aria-label="${S.heading}"><h3 class="sh">${S.heading}</h3><div class="plats">${rows}</div></section>`;
}
