// App v5 My videos: the renderers. Pure: model in, markup out (core/html.js escapes every value). No style attributes: classes are in css/videos.css.
import { html } from '../../core/html.js';
import { findStoryLink } from '../ideas/ways-in.js';
import { filmedButton } from '../recording/ways-in.js';
import { pictureOf, videoPicture } from '../../ui/video-picture.js';
import { icon } from '../../ui/icons.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { home as W } from '../../strings/en.home.js';
import { RISO } from '../../strings/en.riso-desk.js';
import { PAGE } from './videos.model.js';
import { ASIDE } from '../../strings/en.aside.js';
import { goneLine } from '../../ui/film-gone.js';

const V = STRINGS.videos;
const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
const PLATFORM_ICON = Object.freeze({ instagram: 'ig', youtube: 'yt', facebook: 'fb' });

const headView = (note = '', title = V.title) => html`<h1 class="sec">${title}${note ? html` <span>${note}</span>` : ''}</h1>`;

/** The headline says the state: what did not go out, else how many wait for him; the name of the page only when nothing does. */
function stateWords(page) {
  if (page.searching) return V.title;
  if (page.notOut) return page.notOut === 1 ? V.notOutOne : fmt(V.notOut, { n: page.notOut });
  if (page.needs) return page.needs === 1 ? V.needsOne : fmt(V.needs, { n: page.needs });
  return V.title;
}

/** "3 videos match "gemini": 1 in Drafts, 2 in Posted", or the number of videos. */
function countWords(page, search) {
  if (!page.searching) return page.total === 1 ? V.countOne : fmt(V.count, { n: page.total });
  const where = page.tabs.filter((t) => t.count).map((t) => fmt(V.matchIn, { n: t.count, tab: t.label })).join(', ');
  return fmt(page.total === 1 ? V.matchOne : V.match, { n: page.total, q: search.trim(), where });
}

const tabView = (t, page) => html`<button type="button" class="vtab" data-tab="${t.key}" data-focus="tab-${t.key}" aria-pressed="${t.key === page.tab ? 'true' : 'false'}"${page.searching && !t.count ? html` disabled` : ''}>${t.label} <span class="n">${t.count}</span></button>`;

const pictureView = (row, tiny) => html`<span class="fr${pictureOf(row) ? '' : ' nopic'}">${videoPicture(row, { lazy: true, tiny })}</span>`;

const platformsView = (keys) => (keys.length
  ? html`${keys.map((k) => icon(PLATFORM_ICON[k], { small: true }))}<span class="sr"> ${fmt(V.onPlatforms, { platforms: LIST.format(keys.map((k) => STRINGS.post.platform[k])) })}</span>`
  : '');

const andList = (words) => LIST.format(words);

/** Under the row's action, side by side: "Try again" for a script that was not written, and "Set aside". */
function underView(row, asking) {
  const again = row.again ? html`<button type="button" class="btn sm vagain" data-again="${row.id}" data-focus="again-${row.id}">${STRINGS.home.retry}<span class="sr">: ${row.title}</span></button>` : '';
  const aside = row.aside && asking !== row.id ? html`<button type="button" class="vaside-btn" data-aside="${row.id}" data-focus="aside-${row.id}">${ASIDE.button}<span class="sr">: ${row.title}</span></button>` : '';
  return again || aside ? html`<div class="vunder">${again}${aside}</div>` : '';
}

/** With something standing on the piece, the row says it and asks first; both answers are tied to the question. */
function askView(row, asking) {
  if (!row.aside || asking !== row.id) return '';
  return html`<div class="vask" role="group" aria-label="${row.title}"><span id="vask-${row.id}">${fmt(ASIDE.ask, { what: andList(row.aside) })}</span><button type="button" class="btn sm" aria-describedby="vask-${row.id}" data-aside-yes="${row.id}" data-focus="yes-${row.id}">${ASIDE.yes}</button><button type="button" class="btn sm" aria-describedby="vask-${row.id}" data-aside-no="no" data-focus="no-${row.id}">${ASIDE.keep}</button></div>`;
}

/** One button for everything untouched for 30 days: it shows the list first. */
function oldView(page, listing) {
  const n = page.old.length;
  if (!n) return '';
  if (!listing) return html`<p class="vold"><button type="button" class="btn sm" data-old data-focus="old">${n === 1 ? ASIDE.oldOne : fmt(ASIDE.old, { n })}</button></p>`;
  const line = (r) => html`<li><b${r.lang ? html` lang="${r.lang}"` : ''}>${r.title}</b><span>${r.date}${r.aside?.length ? html` · ${fmt(ASIDE.has, { what: andList(r.aside) })}` : ''}</span></li>`;
  return html`<section class="box vold-list" aria-labelledby="vold-h"><h2 id="vold-h">${fmt(ASIDE.listTitle, { n })}</h2><p>${ASIDE.listSay}</p><ul>${page.old.map(line)}</ul><p class="vold-acts"><button type="button" class="btn k" data-old-yes data-focus="old-yes">${n === 1 ? ASIDE.confirmOne : fmt(ASIDE.confirm, { n })}</button><button type="button" class="btn" data-old-no="no" data-focus="old-no">${ASIDE.keepThem}</button></p></section>`;
}

/** The one place for what he set aside: closed until he opens it (open while a search finds something in it). */
function awayView(page, open) {
  if (!page.aside?.length) return '';
  const line = (r) => html`<li><a href="${r.href}"${r.lang ? html` lang="${r.lang}"` : ''}>${r.title}</a><time>${r.date}</time><button type="button" class="btn sm" data-bring="${r.id}" data-focus="bring-${r.id}">${ASIDE.back}<span class="sr">: ${r.title}</span></button></li>`;
  return html`<details class="vaside"${open || page.searching ? html` open` : ''}><summary data-focus="away">${fmt(ASIDE.section, { n: page.aside.length })}</summary><ul>${page.aside.map(line)}</ul></details>`;
}

const saidView = (said) => (said ? html`<p class="vsaid">${said}</p>` : '');

/** One row with its one next action: the link covers the whole row. Make, Edit and the other steps are on the screen it opens. */
function rowView(row, reels, main, quiet, asking) {
  return html`<li class="vc${quiet ? ' vq' : ''}">${pictureView(row, quiet)}<h3 class="vname"${row.lang ? html` lang="${row.lang}"` : ''}>${row.title}</h3>
<div class="m"><span class="chip ${row.tone}${row.says ? ' says' : ''}${row.again ? ' why' : ''}">${row.note}${platformsView(row.platforms)}</span>${row.date ? html`<time datetime="${row.at}">${row.date}</time>` : ''}</div>
${goneLine(row.gone)}<a class="vl${main ? ' btn y' : ''}" href="#/${row.to}/${encodeURIComponent(row.id)}">${row.action}<span class="sr">: ${row.title}</span></a>${reels?.has(row.id) ? html`<a class="vreel" href="${reels.get(row.id)}">${RISO.link}<span class="sr">: ${row.title}</span></a>` : ''}${underView(row, asking)}${askView(row, asking)}</li>`;
}

// One black button: the first row's, when something there waits for him (the newest stands first). Posted rows ask nothing.
const QUIET_AFTER = 3; // the rows that need him which stand out; a list only one row longer stays as it is
function groupView(g, page, reels, first, asking) {
  const quiet = page.tab === 'needs' && !page.searching && g.rows.length > QUIET_AFTER + 1;
  const head = () => html`<li class="vq-head"><h3>${fmt(V.quietHead, { n: g.rows.length - QUIET_AFTER })}</h3></li>`;
  const rows = g.rows.map((row, i) => html`${quiet && i === QUIET_AFTER ? head() : ''}${rowView(row, reels, first && i === 0 && page.tab !== 'posted', quiet && i >= QUIET_AFTER, asking)}`);
  return html`<h2 class="${g.label ? 'vmonth' : 'sr'}">${g.label || page.tabs.find((t) => t.key === page.tab).label}</h2><ul class="vgrid ${page.tab}">${rows}</ul>`;
}

const clearView = html`<button type="button" class="btn vclear" data-clear>${V.clear}</button>`;
/** The last list stays on the page when the app stops answering, and says so. */
const staleView = html`<p class="board-state vstale" role="status"><span>${V.stale}</span><button type="button" class="btn sm" data-retry>${STRINGS.home.retry}</button></p>`;

const moreView = (page) => (page.hidden
  ? html`<div class="vmore"><button type="button" class="btn" data-more="videos">${fmt(V.showMore, { n: Math.min(PAGE, page.hidden) })}</button><span>${fmt(V.shownOf, { n: page.count - page.hidden, total: page.count })}</span></div>`
  : '');

/** The screen for loaded data: the tabs with their counts, and the rows of the one that is open. `stale` = the app's last answer failed. */
export function pageView(page, { search = '', stale = false, reels = null, asking = '', listing = false, awayOpen = false, said = '' } = {}) {
  const old = stale ? staleView : '';
  const away = html`${saidView(said)}${awayView(page, awayOpen)}`;
  if (page.searching && !page.total) return html`${headView()}${old}<div class="board-state"><span role="status">${fmt(V.noMatch, { q: search.trim() })}</span>${clearView}</div>${away}`;
  if (!page.total && page.aside?.length) return html`${headView()}${old}<p class="board-state">${ASIDE.allAside}</p>${away}`;
  if (!page.total) return html`${headView()}${old}<div class="board-state vnone"><span>${V.none}</span><a class="btn" href="#/home">${V.start}</a>${filmedButton}${findStoryLink()}</div>`;
  const rows = page.count ? page.groups.map((g, i) => groupView(g, page, reels, i === 0 && !(listing && page.old.length), asking)) : html`<p class="board-state">${page.tab === 'needs' ? V.nothingNeeded : V.empty}</p>`;
  return html`${headView(countWords(page, search), stateWords(page))}${old}${page.searching ? clearView : ''}${saidView(said)}${oldView(page, listing)}<div class="vtabs" role="group" aria-label="${V.tabs}">${page.tabs.map((t) => tabView(t, page))}</div>${rows}${moreView(page)}${awayView(page, awayOpen)}${reels?.size ? html`<p class="vreels"><a class="link" href="#/riso">${RISO.listTitle}</a></p>` : ''}`;
}

/** The place of the rows while loading failed: the reason and Try again. */
export const errorView = (why) => html`${headView()}<div class="board-state" role="alert"><span>${fmt(STRINGS.home.loadFailed, { why })}</span><button type="button" class="btn sm" data-retry>${STRINGS.home.retry}</button></div>`;

/** The place of the rows until the first answer. */
export const loadingView = () => html`${headView()}<p class="muted" role="status">${W.loading}</p>`;

const lookFrame = (look) => (look.still
  ? html`<span class="fr look-${look.key}"><span class="tag ${look.tag}">${look.label}</span></span>`
  : html`<span class="fr txtcard"><span>${STRINGS.looks.text.sampleTop}<br><mark>${STRINGS.looks.text.sampleMark}</mark></span><span class="tag ${look.tag}">${look.label}</span></span>`);

/** The 6 looks, with what each is best for: closed until he opens it. A look is picked on Script, so the button leads to the drafts. */
export function looksView(looks) {
  return html`<details class="looks-more"><summary>${V.looks} <span>${V.looksNote}</span></summary>
<ul class="looks">${looks.map((l) => html`<li class="lk">${lookFrame(l)}<b>${l.label}</b><span class="d">${l.use}</span></li>`)}</ul><button type="button" class="btn" data-drafts>${V.looksGo}</button></details>`;
}
