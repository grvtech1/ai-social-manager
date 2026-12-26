// "Show a web page", the desk: the line he says, the slip where he chooses the page, and the print of it with his marks drawn in
// marker pen. Pure: model in, markup out (the drawing is SVG with numbers, so no style attribute is needed).
import { html } from '../../core/html.js';
import { ownFile } from '../../core/own-path.js';
import { fmt } from '../../strings/en.js';
import { PAGECARD as W } from '../../strings/en.pagecard.js';
import { icon } from '../../ui/icons.js';
import { lineRects } from './page.words.model.js';

const off = (yes) => (yes ? html` aria-disabled="true"` : '');
export const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

export const topView = ({ back, title = '', lang = '' }) => html`<div class="ptop pc-top"><a class="back" href="${back.href}">${icon('back', { small: true })}${back.label}</a><h1 class="vt"${lang ? html` lang="${lang}"` : ''}>${title}</h1></div>`;

export const loadingView = () => html`<div class="board-state" role="status"><span>${W.loading}</span></div>`;
export const failedView = (problem) => html`<div class="board-state pc-failed" role="alert"><b>${problem.message}</b>${problem.fix ? html`<span>${problem.fix}</span>` : null}${problem.final ? html`<a class="btn" href="#/videos">${W.videos}</a>` : html`<button type="button" class="btn" data-act="reload" data-focus="reload">${W.again}</button>`}</div>`;

/** The head of the page: what this screen does, and the words of the line the page goes on. */
export const lineView = (screen, lang = '') => html`<header class="pc-head"><h2>${W.title}</h2>${screen.n ? html`<p class="pc-line"><span>${fmt(W.lineHead, { n: screen.n })}</span> <q${lang ? html` lang="${lang}"` : ''}>${screen.line}</q></p>` : null}</header>`;

export const blockView = (block, back) => html`<div class="board-state pc-block" role="status"><span>${block.text}</span><a class="btn" href="${block.href ?? back.href}">${block.words ?? back.label}</a></div>`;

function sourceList(screen, ui) {
  const radio = (value, body) => html`<label class="pc-source"><input type="radio" name="source" value="${value}" data-focus="source-${value}"${ui.source === value ? html` checked` : ''}${off(ui.busy)}><span>${body}</span></label>`;
  return html`<fieldset class="pc-sources"><legend>${W.sources}</legend>${screen.sources.length ? screen.sources.map((s) => radio(s.id, html`<b>${s.publisher || hostOf(s.url)}</b> <span class="pc-t">${s.title}</span> <span class="pc-host">${hostOf(s.url)}</span>`)) : html`<p class="pc-why">${W.noSources}</p>`}${radio('url', html`<b>${W.other}</b>`)}</fieldset>${ui.source === 'url' ? html`<label class="pc-field"><span>${W.address}</span><input type="url" name="url" value="${ui.url}" maxlength="500" autocomplete="off" spellcheck="false" data-focus="url"></label>` : null}`;
}

function earlierList(screen, draft, ui) {
  const pages = screen.earlier.filter((a) => a.id !== draft.asset?.id);
  if (!pages.length) return null;
  return html`<details class="pc-earlier"${screen.laptop ? '' : html` open`}><summary data-focus="earlier">${W.earlier} (${pages.length})</summary><ul>${pages.map((a) => html`<li><span>${a.original_name}</span><button type="button" class="btn sm" data-act="use" data-asset="${a.id}" data-focus="use-${a.id}"${off(ui.busy)}>${W.use}<span class="sr">: ${a.original_name}</span></button></li>`)}</ul></details>`;
}

/** The slip "Which page?"; once a picture lies on the desk it folds to one line with the two ways to change it. */
export function chooseView(screen, draft, ui) {
  const error = ui.captureError ? html`<p class="pc-said bad">${ui.captureError}</p>` : null;
  const taking = ui.busy === 'take' ? html`<p class="pc-said wait">${W.taking}</p>` : null;
  if (draft.asset && !ui.choosing) {
    return html`<div class="pc-chosen">${screen.laptop ? html`<button type="button" class="btn sm" data-act="retake" data-focus="retake"${off(ui.busy || !ui.pageUrl)}>${W.takeAgain}</button>` : null}<button type="button" class="btn sm" data-act="choose" data-focus="choose"${off(ui.busy)}>${W.change}</button></div>${taking}${error}`;
  }
  return html`<section class="pc-choose" aria-labelledby="pc-choose-h"><h3 id="pc-choose-h">${W.which}</h3>
${screen.laptop ? html`${sourceList(screen, ui)}<details class="pc-lower"${ui.top ? html` open` : ''}><summary data-focus="lower">${W.startAt}</summary><label class="pc-field"><span>${W.startAtHint}</span><input type="text" name="top" value="${ui.top}" maxlength="200" data-focus="top"></label></details>
<button type="button" class="btn y pc-take" data-act="take" data-focus="take"${off(ui.busy)}${ui.busy === 'take' ? html` aria-busy="true"` : ''}>${W.take}</button>` : html`<p class="pc-why">${W.phoneCapture}</p>`}
${taking}${error}${earlierList(screen, draft, ui)}${draft.asset ? html`<button type="button" class="link pc-keep" data-act="keep-picture" data-focus="keep-picture">${W.keepPage}</button>` : null}</section>`;
}

const rect = ([x, y, w, h], cls, grow = 0) => html`<rect class="${cls}" x="${x - grow}" y="${y - grow}" width="${w + grow * 2}" height="${h + grow * 2}"${cls === 'box' ? html` rx="8"` : ''}/>`;

/** The boxes the video hides, given his two switches. */
export const hiddenBoxes = (page, draft) => [...(page.blurred?.pii ?? []), ...(draft.blurImages ? page.blurred?.images ?? [] : []), ...(draft.coverFields ? page.blurred?.fields ?? [] : [])];

/** What lies on the picture: hidden parts in grey, his marks in pen with their numbers, and the word a new mark starts at. */
export function inkView(page, draft, places) {
  const size = html` viewBox="0 0 ${page.css.w} ${page.css.h}" preserveAspectRatio="none" aria-hidden="true" focusable="false"`;
  const marks = draft.marks.map((m, i) => {
    const at = places[i];
    if (!at) return null;
    const rects = lineRects(page.words, at.start, at.end);
    if (!rects.length) return null;
    const [x, y] = rects[0];
    const drawn = m.style === 'box'
      ? rect([Math.min(...rects.map((r) => r[0])), Math.min(...rects.map((r) => r[1])), Math.max(...rects.map((r) => r[0] + r[2])) - Math.min(...rects.map((r) => r[0])), Math.max(...rects.map((r) => r[1] + r[3])) - Math.min(...rects.map((r) => r[1]))], 'box', 6)
      : rects.map((r) => rect(r, 'pen', 2));
    return html`<g>${drawn}<circle class="num" cx="${Math.max(14, x - 16)}" cy="${Math.max(14, y)}" r="14"/><text class="num" x="${Math.max(14, x - 16)}" y="${Math.max(14, y) + 6}" text-anchor="middle">${i + 1}</text></g>`;
  });
  const first = draft.first !== null && page.words[draft.first] ? rect(page.words[draft.first].slice(1, 5), 'first', 3) : null;
  return html`<svg class="pc-hide"${size}>${hiddenBoxes(page, draft).map((b) => rect(b, 'gone'))}</svg><svg class="pc-ink"${size}>${marks}${first}</svg>`;
}

/** The print of the page. The drawing on it is filled in by the screen (inkView), so a new mark does not load the picture again. */
export function printView(draft, page, ui) {
  if (!draft.asset) return null;
  const src = ownFile(draft.asset.url) ? draft.asset.url : null;
  if (ui.openError) return html`<p class="pc-said bad">${ui.openError}</p>`;
  if (!page || !src) return html`<p class="pc-said wait">${W.opening}</p>`;
  const name = page.page.title || hostOf(page.page.url);
  return html`<div class="pc-tools"><p class="pc-how">${page.words.length ? W.how : W.emptyPicture}</p><button type="button" class="btn sm" data-act="zoom" data-focus="zoom" aria-pressed="false">${W.bigger}</button></div>
<figure class="pc-print"><p class="pc-tape">${hostOf(page.page.url) || draft.asset.original_name}</p><div class="pc-scroll" tabindex="0" role="group" aria-label="${fmt(W.printAlt, { title: name })}" data-scroll><div class="pc-sheet" data-sheet><img src="${src}" width="${page.css.w}" height="${page.css.h}" alt="${fmt(W.printAlt, { title: name })}" data-still><div data-ink></div></div></div><figcaption>${name}</figcaption></figure>`;
}
