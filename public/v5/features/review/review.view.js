// App v5 W3.2 S4: the Review screen's markup. Pure: model in, markup out (core/html.js escapes every value). No style attributes.
// Read-only: no box to tick and no control that changes anything. Slots (review.slots.js) get an empty place to fill.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { CHECK_POST } from '../../strings/en.check-post.js';
import { LOGO, stageTrackView, stageLinks, doneSteps } from '../post/post.view.js';
import { MAKING } from '../../strings/en.making.js';
import { REMAKE } from '../../strings/en.remake.js';
import { remakePanel } from './remake.view.js';
import { sourcesPanel } from './sources.view.js';
import { factsPanel } from './facts.view.js';
import { changePanel } from './change.view.js';
import { seenPanel } from './seen.view.js';
import { problemsView, passedView, quietView, yoursView } from './checks.view.js';
import { claimsPanel } from './claims.view.js';
import { HOW } from '../../strings/en.how.js';
import { captionsLink } from '../captions/way-in.view.js';
import { goneView } from '../../ui/film-gone.js';

const R = STRINGS.review;
const CHECK_STAGE = 3; // Script, Make or Record, Edit, Check, Post
const many = (n, forms) => fmt(n === 1 ? forms.one : forms.many, { n });

/** A page with one message and the way back (and Try again after a failed load). */
export const plainPage = (text, { retry = false } = {}) => html`<div class="wrap rv-page"><div class="board-state" role="alert"><span>${text}</span><a class="btn sm" href="#/videos">${R.back}</a>${retry ? html`<button type="button" class="btn sm" data-retry>${R.retry}</button>` : ''}</div></div>`;

const topView = (m) => html`<div class="ptop"><a class="back" href="#/videos">${icon('back', { small: true })}${R.back}</a><h1 class="vt"${m.lang ? html` lang="${m.lang}"` : ''}>${m.title}</h1>${stageTrackView(CHECK_STAGE, { links: { ...stageLinks({ id: m.id, make: m.workshop === 'make' }), ...m.making?.links }, done: m.making?.done ?? doneSteps({ made: !m.problem || m.problem === 'noChecks' }) })}</div>`;

/** "You can make it again on this page" only where the button is (remake.panel.js); else where he can. */
function failedMake({ id, remake }) {
  const words = CHECK_POST.madeElsewhere;
  if (!remake || remake.render) return html`<p class="say bad">${R.makeFailed}</p>`;
  if (!remake.open) return html`<p class="say bad">${words.closed}</p>`;
  if (remake.imported) return html`<p class="say bad">${words.imported}</p>`;
  return html`<p class="say bad">${words.presenter} <a class="tlink" href="#/make/${encodeURIComponent(id)}">${words.open}</a></p>`;
}

function videoView(m) {
  if (m.problem === 'noVideo' || m.problem === 'notMade') return html`<p class="empty">${m.problem === 'notMade' ? R.notMade : R.noVideo}</p>`;
  if (m.problem === 'makeFailed') return failedMake(m);
  if (m.gone) return goneView(m.gone, m.posterUrl, m.tz);
  if (!m.videoUrl) return html`<p class="say bad">${R.missingFile}</p>`;
  const label = m.versionNo ? fmt(R.exact, { n: m.versionNo }) : R.exactNoNo;
  return html`<figure class="rv-video"><figcaption>${label}${m.news ? html`<span class="rv-news">${m.news}</span>` : ''}</figcaption><video class="review-video" src="${m.videoUrl}"${m.posterUrl ? html` poster="${m.posterUrl}"` : ''} controls preload="metadata" playsinline aria-label="${label}"></video><div class="vn-add" data-notes-add></div><p class="say bad rv-missing" role="status" hidden>${R.missingFile}</p></figure>${m.fbCut ? html`<p class="rv-note">${R.fbCut} <a class="tlink" href="#/post/${encodeURIComponent(m.id)}">${R.openPost}</a></p>` : ''}`;
}

const filesView = (m) => (m.files.length ? html`<p class="rv-files"><b>${R.filesTitle}</b>${m.files.map((f) => html`<a class="tlink" href="${f.url}" download>${f.name}</a>`)}</p>` : '');

/** Where each platform stands, in the Post screen's words (the word only: what to do is on the Post screen); a copy of an earlier version says so. */
function standsView(m) {
  if (!m.states.length) return '';
  const rows = m.states.map((e) => html`<div class="pl"><span class="lg lg-${e.key}">${icon(LOGO[e.key])}</span><div><b>${e.name}</b></div><div class="rt"><span class="chip ${e.tone}">${e.earlier ? fmt(R.earlier, { word: e.word }) : e.word}</span></div></div>`);
  return html`<section class="box rv-stands" aria-label="${R.stands}"><h3 class="sh">${R.stands}</h3><div class="plats">${rows}</div></section>`;
}

// A video from his recording has no sources of a script: its own dates and numbers are checked there.
const factsOf = (m) => (m.workshop === 'edit' ? factsPanel() : '');

/** Everything that holds, one folded line each; a line opens by itself only when it holds something for him. */
const folds = (...rows) => html`<div class="box rv-folds">${rows}</div>`;

const postLink = (m, main = true) => html`<a class="btn${main ? ' k' : ''}" href="#/post/${encodeURIComponent(m.id)}">${R.openPost}</a>`;

/** The words for what is wrong, or '' when nothing is. */
const seeLabel = (m) => {
  const count = (key) => m.groups.find((g) => g.key === key)?.checks.length ?? 0;
  if (count('fix')) return many(count('fix'), CHECK_POST.see.fix);
  const look = count('care') + count('warn');
  return look ? many(look, CHECK_POST.see.warn) : '';
};

/** On a phone only: the way down, which all stands under the video there. First to what is wrong, then to his own ticks. */
const tickButton = (m) => {
  const n = (m.counts?.manual ?? 0) + m.screens;
  const see = seeLabel(m);
  return html`<button type="button" class="btn k rv-tick" data-first${see ? html` data-see="${see}"` : ''}>${see || (n ? many(n, R.tick) : R.first)}</button>`;
};

const linksView = (m, inReview) => (inReview || m.workshop === 'make'
  ? html`<p class="rv-acts">${inReview ? html`<a class="btn sm" href="#/how/${encodeURIComponent(m.id)}?from=check">${HOW.link}</a>` : ''}${m.workshop === 'make' ? captionsLink(m.id, 'check') : ''}</p>` : '');

/** The whole screen. slots = the features that fill places here (review.slots.js); with none, the older app is named. */
export function reviewView(m, { slots = [], changed = false, notice = '', ready = false } = {}) {
  // notice = what he just did (the video was rejected): a status line the focus can go to. ready = it was made while this page was open.
  const top = html`${topView(m)}${notice ? html`<p class="rv-note" id="rv-notice" role="status" tabindex="-1">${notice}</p>` : ''}${changed ? html`<p class="rv-note" role="status">${REMAKE.changed}</p>` : ''}`;
  if (m.making) return html`<div class="wrap rv-page">${top}<div data-making></div>${folds(seenPanel(), factsOf(m), claimsPanel(m.claims), sourcesPanel(m.sources))}</div>`;
  if (m.kind === 'notReady' || m.kind === 'stopped') return html`<div class="wrap rv-page">${top}<p class="empty rv-early">${m.kind === 'stopped' ? R.stopped : m.failed ? R.failed : R.notReady}</p>${m.kind === 'notReady' ? html`${folds(seenPanel(), factsOf(m), claimsPanel(m.claims), sourcesPanel(m.sources))}${remakePanel()}<p class="rv-acts"><a class="btn" href="#/${m.workshop}/${encodeURIComponent(m.id)}">${R.workshop[m.workshop]}</a>${m.workshop === 'make' ? captionsLink(m.id, 'check') : ''}</p>` : ''}</div>`;
  if (m.kind === 'posts') return html`<div class="wrap rv-page">${top}${standsView(m)}${goneView(m.gone, m.posterUrl, m.tz)}<p class="rv-acts">${postLink(m)}</p><div data-notes></div>${filesView(m)}${folds(factsOf(m), claimsPanel(m.claims), sourcesPanel(m.sources))}</div>`;
  const inReview = m.kind === 'review';
  const inBox = inReview && slots.length > 0;
  const head = inReview ? R.heading : (m.versionNo ? fmt(R.approved, { n: m.versionNo }) : R.approvedNoNo);
  // A failed make leaves nothing to approve, so there is no Approve box.
  const places = inReview && m.problem !== 'makeFailed' ? (slots.length ? slots.map((_, i) => html`<div class="rv-slot" id="rv-slot-${i}"></div>`) : html`<p class="muted rv-older">${R.olderApp}</p>`) : '';
  const watch = inReview && m.videoUrl && (!m.problem || m.problem === 'noChecks');
  const judged = !['noVideo', 'notMade', 'makeFailed'].includes(m.problem);
  const more = html`${seenPanel()}${factsOf(m)}${claimsPanel(m.claims)}${sourcesPanel(m.sources)}${judged ? html`${yoursView(m, { inBox, done: !inReview })}${quietView(m)}${passedView(m)}` : ''}`;
  const strip = watch && ready;
  return html`<div class="wrap rv-page">${top}${strip ? html`<div class="phead"><h2 id="rv-notice" tabindex="-1">${MAKING.isReady}</h2></div>` : ''}
    ${watch ? '' : html`<section class="rv-head"><h2 tabindex="-1">${head}</h2>${inReview ? '' : postLink(m)}</section>`}
    <div class="rv-grid">${m.editWaits ? html`<div class="rv-waits" data-waits-slot></div>` : ''}<div class="rv-left">
      ${watch ? html`<section class="box rv-watch">${strip ? '' : html`<div class="rv-head"><h2 tabindex="-1">${REMAKE.watch}</h2></div>`}
        ${videoView(m)}${filesView(m)}</section>${m.firstOpen ? tickButton(m) : ''}` : html`${videoView(m)}${filesView(m)}`}
      ${linksView(m, inReview)}
    </div><div class="rv-right"><div data-notes></div>${standsView(m)}${judged ? problemsView(m, { verdict: inReview }) : ''}${places}${inReview ? html`<p class="vn-ok" data-notes-ok hidden></p>` : ''}${folds(more)}${changePanel(inReview ? remakePanel() : '')}</div></div></div>`;
}
