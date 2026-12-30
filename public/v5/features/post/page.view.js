// The frame of the Post screen: every place the route draws into, the loading sentence that stands there first, and the page of a video that
// could not be opened. Pure. The four decisions (plan.view.js) are sections with one line each and their fields under it.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS } from '../../strings/en.js';
import { LOADING } from '../../strings/en.loading.js';
import { PLAN } from '../../strings/en.post-plan.js';
import { PLAN_ROWS } from './plan.model.js';
import { partHead } from './shapes.view.js';

const P = STRINGS.post;
const say = (id) => html`<p class="say" id="${id}" role="status" aria-live="polite" tabindex="-1"></p>`;
// `said`: what came of a press. It stands outside the folded part, so that it is read out also when the row was closed.
const row = (key, id, fields, said = '') => html`<section class="box pr-row" id="${id}" aria-labelledby="pr-${key}"><div class="pr-head" id="ph-${key}"></div><div class="pr-body" id="pb-${key}" hidden>${fields}</div>${said}</section>`;
const ghosts = PLAN_ROWS.map(() => html`<span class="p-ghost p-ghost-row"></span>`);

/** The class of the page once it is drawn; before that it also has is-loading (post.css shows only #p-load then). */
export const PAGE_CLASS = 'wrap post-page';

export const postPage = () => html`<div class="${PAGE_CLASS} is-loading"><div id="p-load"><div class="ptop"><a class="back" href="#/videos">${icon('back', { small: true })}${P.back}</a></div><p class="p-load" role="status">${LOADING.post}</p><div class="pgrid" aria-hidden="true"><span class="p-ghost p-ghost-video"></span><div class="pplan">${ghosts}</div></div></div>
<div id="p-top"></div><div id="p-head"></div><div id="p-again"></div><div id="p-states"></div><p class="sr" id="p-now" role="status" aria-live="polite"></p>${say('p-after-say')}<div id="p-live"></div>${say('p-live-say')}<div id="p-catch"></div>${say('p-catch-say')}${say('p-decide-say')}
<div class="pgrid"><aside class="pv" id="p-preview" aria-label="${P.preview}"></aside><div class="pplan">
${row('where', 'p-where', html`<div id="p-plats"></div><div id="p-fbcut"></div>`, html`${say('p-plats-say')}${say('p-fb-say')}`)}
${row('when', 'p-when-box', html`<div id="p-when"></div>`)}
${row('cover', 'p-cover-box', html`<div id="p-cover"></div><div id="p-cover-opts"></div>`)}
${row('caption', 'p-edit', html`<div id="p-cap"></div>`)}
<section class="bg" id="p-before" aria-labelledby="bg-h" hidden><div id="p-bg-body"></div>${say('p-bg-say')}</section>
<details class="box shapes" id="p-shapes" hidden>${partHead()}<div id="p-shapes-body"></div>${say('p-shapes-say')}</details>
</div></div><div id="p-go"></div><div id="p-decide"></div></div>`;

/** retry = the video could not be read, and reading it again may work. */
export const plainPage = (text, { retry = false } = {}) => html`<div class="${PAGE_CLASS}"><div class="board-state" role="alert"><span>${text}</span>${retry ? html`<button type="button" class="btn sm k" data-reload>${PLAN.retry}</button>` : ''}<a class="btn sm" href="#/videos">${P.back}</a></div></div>`;
