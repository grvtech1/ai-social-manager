// App v5 W3.2 S4: the Review screen's markup. Pure: model in, markup out (core/html.js escapes every value). No style attributes.
// Read-only: no box to tick and no control that changes anything. Slots (review.slots.js) get an empty place to fill.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { LOGO, stageTrackView, stageLinks, doneSteps } from '../post/post.view.js';
import { REMAKE } from '../../strings/en.remake.js';
import { remakePanel } from './remake.view.js';
import { sourcesPanel } from './sources.view.js';
import { factsPanel } from './facts.view.js';
import { changePanel } from './change.view.js';
import { seenPanel } from './seen.view.js';
import { playsView } from './jump.view.js';
import { claimsPanel } from './claims.view.js';
import { HOW } from '../../strings/en.how.js';
import { captionsLink } from '../captions/way-in.view.js';

const R = STRINGS.review;
const CHECK_STAGE = 3; // Script, Make or Record, Edit, Check, Post
const many = (n, forms) => fmt(n === 1 ? forms.one : forms.many, { n });

/** A page with one message and the way back (and Try again after a failed load). */
export const plainPage = (text, { retry = false } = {}) => html`<div class="wrap rv-page"><div class="board-state" role="alert"><span>${text}</span><a class="btn sm" href="#/videos">${R.back}</a>${retry ? html`<button type="button" class="btn sm" data-retry>${R.retry}</button>` : ''}</div></div>`;

const topView = (m) => html`<div class="ptop"><a class="back" href="#/videos">${icon('back', { small: true })}${R.back}</a><h1 class="vt"${m.lang ? html` lang="${m.lang}"` : ''}>${m.title}</h1>${stageTrackView(CHECK_STAGE, { links: stageLinks({ id: m.id, make: m.workshop === 'make' }), done: doneSteps({ made: !m.problem || m.problem === 'noChecks' }) })}</div>`;

function videoView(m) {
  if (m.problem === 'noVideo' || m.problem === 'notMade') return html`<p class="empty">${m.problem === 'notMade' ? R.notMade : R.noVideo}</p>`;
  if (m.problem === 'makeFailed') return html`<p class="say bad">${R.makeFailed}</p>`;
  if (!m.videoUrl) return html`<p class="say bad">${R.missingFile}</p>`;
  const label = m.versionNo ? fmt(R.exact, { n: m.versionNo }) : R.exactNoNo;
  return html`<figure class="rv-video"><figcaption>${label}</figcaption><video class="review-video" src="${m.videoUrl}"${m.posterUrl ? html` poster="${m.posterUrl}"` : ''} controls preload="metadata" playsinline aria-label="${label}"></video><p class="say bad rv-missing" role="status" hidden>${R.missingFile}</p></figure>${m.fbCut ? html`<p class="rv-note">${R.fbCut} <a class="tlink" href="#/post/${encodeURIComponent(m.id)}">${R.openPost}</a></p>` : ''}`;
}

const filesView = (m) => (m.files.length ? html`<p class="rv-files"><b>${R.filesTitle}</b>${m.files.map((f) => html`<a class="tlink" href="${f.url}" download>${f.name}</a>`)}</p>` : '');

const countsText = (c, screens, done) => [many(c.passed, R.counts.passed), many(c.warns, R.counts.warns), fmt(done ? R.counts.done : R.counts.manual, { n: c.manual + screens })].join(', ');
const checkItem = (c) => html`<li data-check="${c.id}" tabindex="-1">${c.plays?.length ? html`<span>${c.name}</span>${playsView(c)}` : c.name}</li>`;

// inBox: the Approve box below lists his checks, so this list points there instead of listing them twice. done: approved.
function groupView(g, { inBox, done }) {
  if (g.key === 'passed') return html`<details class="rv-passed"><summary>${fmt(R.passedCount, { n: g.checks.length })}</summary><ul class="rv-list">${g.checks.map(checkItem)}</ul></details>`;
  if (g.key === 'yours' && inBox) return html`<p class="line rv-below">${many(g.checks.length, R.yoursBelow)}</p>`;
  const title = g.key === 'yours' && done ? R.groups.yoursDone : R.groups[g.key];
  return html`<h3 class="sh rv-${g.key}">${title} <span>${g.checks.length}</span></h3><ul class="rv-list">${g.checks.map(checkItem)}</ul>`;
}

export function checksView(m, opts) {
  if (m.problem === 'noVideo' || m.problem === 'notMade' || m.problem === 'makeFailed') return '';
  if (m.problem === 'noChecks') return html`<section class="box rv-checks"><p class="empty">${R.noChecks}</p></section>`;
  const groups = m.groups.map((g) => groupView(g, opts));
  return html`<section class="box rv-checks" aria-label="${R.checksTitle}"><h3 class="sh">${R.checksTitle}</h3>${opts.summaryAbove ? '' : html`<p class="line">${countsText(m.counts, m.screens, opts.done)}</p>`}${groups}</section>`;
}

/** Where each platform stands, in the Post screen's words (the word only: what to do is on the Post screen); a copy of an earlier version says so. */
function standsView(m) {
  if (!m.states.length) return '';
  const rows = m.states.map((e) => html`<div class="pl"><span class="lg lg-${e.key}">${icon(LOGO[e.key])}</span><div><b>${e.name}</b></div><div class="rt"><span class="chip ${e.tone}">${e.earlier ? fmt(R.earlier, { word: e.word }) : e.word}</span></div></div>`);
  return html`<section class="box rv-stands" aria-label="${R.stands}"><h3 class="sh">${R.stands}</h3><div class="plats">${rows}</div></section>`;
}

// A video from his recording has no sources of a script: its own dates and numbers are checked there.
const pagesPanels = (m) => html`${m.workshop === 'edit' ? factsPanel() : ''}${sourcesPanel(m.sources)}`;

const postLink = (m) => html`<a class="btn" href="#/post/${encodeURIComponent(m.id)}">${R.openPost}</a>`;

/** The whole screen. slots = the features that fill places here (review.slots.js); with none, the older app is named. */
export function reviewView(m, { slots = [], changed = false, notice = '' } = {}) {
  // notice = what he just did (the video was rejected): a status line the focus can go to.
  const top = html`${topView(m)}${notice ? html`<p class="rv-note" id="rv-notice" role="status" tabindex="-1">${notice}</p>` : ''}${changed ? html`<p class="rv-note" role="status">${REMAKE.changed}</p>` : ''}`;
  if (m.kind === 'notReady' || m.kind === 'stopped') return html`<div class="wrap rv-page">${top}<p class="empty rv-early">${m.kind === 'stopped' ? R.stopped : m.failed ? R.failed : R.notReady}</p>${m.kind === 'notReady' ? html`${seenPanel()}${pagesPanels(m)}${claimsPanel(m.claims)}${remakePanel()}<p class="rv-acts"><a class="btn" href="#/${m.workshop}/${encodeURIComponent(m.id)}">${R.workshop[m.workshop]}</a>${m.workshop === 'make' ? captionsLink(m.id, 'check') : ''}</p>` : ''}</div>`;
  if (m.kind === 'posts') return html`<div class="wrap rv-page">${top}${standsView(m)}${filesView(m)}${pagesPanels(m)}${claimsPanel(m.claims)}<p class="rv-acts">${postLink(m)}</p></div>`;
  const inReview = m.kind === 'review';
  const head = inReview ? R.heading : (m.versionNo ? fmt(R.approved, { n: m.versionNo }) : R.approvedNoNo);
  const first = inReview && m.firstOpen ? html`<button type="button" class="btn k" data-first>${R.first}</button>` : '';
  const places = inReview ? (slots.length ? slots.map((_, i) => html`<div class="rv-slot" id="rv-slot-${i}"></div>`) : html`<p class="muted rv-older">${R.olderApp}</p>`) : '';
  const watch = inReview && m.videoUrl && (!m.problem || m.problem === 'noChecks');
  const summary = watch && m.counts ? html`<p class="line">${countsText(m.counts, m.screens, false)}</p>` : '';
  return html`<div class="wrap rv-page">${top}
    ${watch ? '' : html`<section class="rv-head"><h2 tabindex="-1">${head}</h2>${first}</section>`}
    <div class="rv-grid"><div class="rv-left">
      ${watch ? html`<section class="box rv-checks rv-watch"><div class="rv-head"><h2 tabindex="-1">${REMAKE.watch}</h2></div>
        ${videoView(m)}${filesView(m)}${summary}</section>${first ? html`<div class="rv-head">${first}</div>` : ''}` : html`${videoView(m)}${filesView(m)}`}
      ${inReview ? remakePanel() : ''}
      ${inReview || m.workshop === 'make' ? html`<p class="rv-acts">${inReview ? html`<a class="btn sm" href="#/how/${encodeURIComponent(m.id)}?from=check">${HOW.link}</a>` : ''}${m.workshop === 'make' ? captionsLink(m.id, 'check') : ''}</p>` : ''}
    </div><div class="rv-right">${standsView(m)}${seenPanel()}${pagesPanels(m)}${claimsPanel(m.claims)}
      ${checksView(m, { inBox: inReview && slots.length > 0, done: m.kind === 'approved', summaryAbove: watch })}
      ${places}${changePanel()}${inReview ? '' : html`<p class="rv-acts">${postLink(m)}</p>`}
    </div></div></div>`;
}
