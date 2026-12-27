// UI3 step 9: one picture post as markup. The post is the screen: the stored 4:5 picture large and still, the strip of slides, the caption as
// it will be posted, then the next step (drawn by picture.decide.view.js into the slots). Pure: model in, markup out; no style attributes.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { PIC } from '../../strings/en.pictures.js';
import { fmt } from '../../strings/en.js';
import { MAKE } from '../../strings/en.pictures-make.js';
import { MORE } from '../../strings/en.pictures-more.js';

const S = PIC.slide;
const label = (n, total) => fmt(S.label, { n, total });

const topView = (m) => html`<div class="ptop pic-top"><a class="back" href="#/pictures">${icon('back', { small: true })}${PIC.backToList}</a><h1 class="vt pic-title"${m.lang ? html` lang="${m.lang}"` : ''}>${m.title}</h1><span class="chip ${m.tone}">${m.word}</span></div>`;

const thumbView = (s, at) => html`<li><button type="button" class="pic-thumb" tabindex="${s.n - 1 === at ? 0 : -1}" data-slide="${s.n - 1}" aria-label="${fmt(S.thumb, { n: s.n })}"${s.n - 1 === at ? html` aria-current="true"` : ''}><img src="${s.src}" alt="" decoding="async"></button></li>`; // never lazy: the strip is small and every picture shows at once

const navView = (m, at) => (m.total > 1
  ? html`<div class="pic-nav"><button type="button" class="btn sm pic-arrow" data-nav="prev" aria-label="${S.previous}"${at === 0 ? html` disabled` : ''}>${icon('back', { small: true })}<span class="pic-navtxt">${S.previous}</span></button><p class="pic-count" aria-live="polite">${label(at + 1, m.total)}</p><button type="button" class="btn sm pic-arrow" data-nav="next" aria-label="${S.next}"${at === m.total - 1 ? html` disabled` : ''}><span class="pic-navtxt">${S.next}</span>${icon('arrow', { small: true })}</button></div>`
  : '');

function frameView(m, at) {
  const s = m.slides[at];
  const state = `${m.dimmed ? ' is-dimmed' : ''}${m.noSlides ? ' is-empty' : ''}`;
  const picture = s ? html`<img class="pic-img" src="${s.src}" alt="${s.alt}" decoding="async">` : (m.making ? '' : html`<p class="pic-none">${S.none}</p>`);
  return html`<div class="pic-frame${state}">${picture}${m.making ? html`<p class="pic-draw" role="status">${m.paused ? S.drawingPaused : m.writing ? MAKE.writing.frame : S.drawing}</p>` : ''}</div>`;
}

const captionView = (m) => html`<section class="pic-caption" aria-labelledby="pic-cap-h"><div class="pic-cap-head"><h2 id="pic-cap-h" class="pic-h">${m.key === 'posted' ? PIC.caption.headingPosted : PIC.caption.heading}</h2>${m.caption === null ? '' : html`<button type="button" class="pic-inline-act" data-share="open" data-focus="share" aria-label="${MORE.share.openLabel}">${MORE.share.open}</button>`}</div>${m.caption === null ? html`<p class="muted">${m.writing ? MAKE.writing.caption : PIC.caption.none}</p>` : html`<p class="pic-cap-text">${m.caption}</p>`}</section>`;

const keyLink = html` <a class="link" href="#/settings/accounts?field=gemini_api_key">${MAKE.writing.key}</a>`;

/** A note about a slide. With words of his on it, the note itself is the press that opens them. */
const smallView = (x, i, canWrite) => {
  if (x.text === null) return html`<p class="pic-note">${fmt(PIC.issues, { text: x.issue })}</p>`;
  return canWrite && x.slide !== null
    ? html`<button type="button" class="pic-note pic-small" data-small="${i}" data-focus="small-${i}">${x.text} <u>${MORE.small.press}</u></button>`
    : html`<p class="pic-note">${x.text}</p>`;
};

const notesView = (m, canWrite) => html`${m.small.map((x, i) => smallView(x, i, canWrite))}${m.fixedForm && m.key === 'review' ? html`<p class="pic-note">${MAKE.writing.form}${keyLink}</p>` : ''}${m.why ? html`<p class="pic-note pic-why">${m.why}${m.needsKey ? keyLink : ''}</p>` : ''}`;

/** The post. `active` = the slide on show (0-based). `next`, `bar` and `ask` = the decide view's parts (picture.decide.view.js), drawn into their slots; `edit` = { section, caption, ask } of picture.edit.view.js.
 * `desk` = the slides laid out to be changed (arrange.view.js): they take the place of the post. */
export function pictureView(m, { active = 0, next = '', bar = '', ask = '', edit = null, desk = null } = {}) {
  const at = Math.min(Math.max(0, active), Math.max(0, m.total - 1));
  const strip = m.total > 1 ? html`<ol class="pic-strip" aria-label="${S.strip}">${m.slides.map((s) => thumbView(s, at))}</ol>` : '';
  const post = desk ? '' : html`<div class="pic-post"${m.making ? html` aria-busy="true"` : ''}>${strip}<div class="pic-stage" role="group" aria-roledescription="carousel" aria-label="${S.stage}" tabindex="0">${frameView(m, at)}${navView(m, at)}</div>
<div class="pic-side">${edit?.section ?? ''}${edit?.caption ?? captionView(m)}${notesView(m, edit?.canWrite === true)}<div class="pic-next" id="pic-next">${next}</div></div></div>`;
  return html`<div class="wrap pic-page">${topView(m)}
${desk ?? post}
<div class="pic-bar" id="pic-bar">${edit?.bar ?? bar}</div><div id="pic-ask">${ask}</div><div id="pic-edit-ask">${edit?.ask ?? ''}</div></div>`;
}

/** The place of the post until it is read: the 4:5 box is already there, so nothing jumps. */
export const pictureLoading = () => html`<div class="wrap pic-page" aria-busy="true"><div class="ptop pic-top"><a class="back" href="#/pictures">${icon('back', { small: true })}${PIC.backToList}</a><h1 class="vt pic-title">${PIC.opening}</h1></div>
<div class="pic-post"><div class="pic-stage"><div class="pic-frame is-empty"></div></div></div></div>`;

/** One sentence and, when asked, one way on (a bad address). */
export const picturePlain = (text) => html`<div class="wrap pic-page"><div class="board-state" role="alert"><span>${text}</span><a class="btn sm" href="#/pictures">${PIC.backToList}</a></div></div>`;

/** The post could not be read: the reason and Try again. */
export const pictureError = (why) => html`<div class="wrap pic-page"><div class="board-state" role="alert"><span>${fmt(PIC.loadFailed, { why })}</span><button type="button" class="btn sm" data-act="retry">${PIC.retry}</button></div></div>`;
