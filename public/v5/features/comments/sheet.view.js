// App v5 Comments: the sheet with the chosen comment: the print of its video, his words as a quote, his answer, and the one main button.
// Pure: data in, markup out.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { COM } from '../../strings/en.comments.js';
import { mainButton, replyProblem, commentLang } from './comments.model.js';
import { videoLine } from './comments.view.js';

const S = COM.sheet;
const LONG = 220; // a longer comment is set smaller and scrolls inside its own paper, so the button stays in sight
const lang = (code) => (code ? html` lang="${code}"` : '');
const platformName = (item) => COM.platform[item.platform] ?? item.platformName;

/** The video it is on: its cover taped down, or its title on paper. */
function printView(item) {
  const title = item.video?.title ?? '';
  const picture = item.cover
    ? html`<img src="${item.cover}" alt="" decoding="async" data-title="${title || S.noCover}">`
    : html`<span class="cm-blank">${title || (item.hasPost ? S.unknown : S.noVideo)}</span>`;
  return html`<figure class="cm-print${item.cover ? '' : ' cm-print-blank'}">${picture}
    <figcaption><span class="cm-vtitle"${lang(commentLang(title))}>${item.video ? title : item.hasPost ? COM.tray.unknownVideo : COM.tray.noVideo}</span>
    <span class="cm-vwhere">${platformName(item)}</span>
    ${item.url ? html`<a class="cm-link" href="${item.url}" target="_blank" rel="noopener noreferrer">${fmt(S.open, { platform: platformName(item) })}</a>` : ''}</figcaption></figure>`;
}

function quoteView(item) {
  const long = item.text.length > LONG;
  return html`<blockquote class="cm-quote cm-k-${item.cat}">
    <p class="cm-kindstamp">${COM.kind[item.cat]}</p>
    <p class="cm-said${long ? ' cm-long' : ''}"${lang(item.lang)}${long ? html` tabindex="0"` : ''}>${item.text}</p>
    <footer><b${lang(commentLang(item.author))}>${item.author}</b><span>${item.age}</span></footer>
  </blockquote>`;
}

/** Why the main button copies, or cannot be pressed. */
function helpLine(item, { connected, problem, text }) {
  if (problem?.kind === 'over') return html`<p class="cm-bad">${fmt(S.over, { n: problem.by, max: item.replyLimit })}</p>`;
  if (problem?.kind === 'placeholder') return html`<p class="cm-bad">${S.placeholder}</p>`;
  if (!item.canSend) return html`<p class="cm-hint">${fmt(S.pasted, { platform: platformName(item) })}</p>`;
  if (!connected) return html`<p class="cm-warn">${fmt(S.notConnected, { platform: platformName(item) })} <a class="cm-link" href="#/settings">${S.settings}</a></p>`;
  return text.trim() ? '' : html`<p class="cm-hint">${S.hint}</p>`;
}

export const countText = (text, max) => fmt(S.count, { n: String(text).trim().length, max });

/** The eight seconds, or the moment after. */
function waitView(wait, id) {
  if (wait.phase !== 'wait') return html`<div class="cm-wait"><p class="cm-wait-n">${COM.wait.sending}</p></div>`;
  return html`<div class="cm-wait"><p class="cm-wait-n" data-count="${id}">${fmt(COM.wait.count, { n: wait.seconds })}</p>
    <div class="cm-track" aria-hidden="true"><i id="cm-shrink" data-left="${wait.left}"></i></div>
    <button type="button" class="btn y cm-main" data-act="undo-send" data-id="${id}" data-focus="main">${COM.wait.undo}</button></div>`;
}

/** The last try may already be on the platform: he looks, then answers. No main button, so Enter cannot answer it. */
function checkView(item) {
  return html`<div class="cm-check">
    <h3>${fmt(COM.check.heading, { platform: platformName(item) })}</h3>
    <p>${item.checkText || (item.lostAnswer ? COM.check.lost : COM.check.why)}</p>
    ${item.url ? html`<p><a class="btn y cm-main" href="${item.url}" target="_blank" rel="noopener noreferrer" data-focus="main">${fmt(S.open, { platform: platformName(item) })}</a></p>` : ''}
    <p class="cm-check-acts"><button type="button" class="btn" data-act="there" data-id="${item.id}" data-focus="there">${COM.check.there}</button>
    <button type="button" class="btn" data-act="not-there" data-id="${item.id}" data-focus="not-there">${COM.check.notThere}</button></p>
  </div>`;
}

function quietView(item, { inLater, topicDone, comparing }) {
  const Q = COM.quiet;
  const open = item.cat !== 'flagged' && item.sendState !== 'check';
  return html`<div class="cm-quiet" role="group" aria-label="${Q.label}">
    ${open ? html`<button type="button" class="cm-link" data-act="compare" data-id="${item.id}" data-focus="compare" aria-expanded="${comparing ? 'true' : 'false'}">${Q.compare}</button>` : ''}
    <button type="button" class="cm-link" data-act="later" data-id="${item.id}" data-focus="later">${inLater ? Q.back : Q.later}</button>
    ${item.status === 'sending' ? '' : html`<button type="button" class="cm-link" data-act="ignore" data-id="${item.id}" data-focus="ignore">${Q.ignore}</button>`}
    <button type="button" class="cm-link" data-act="topic" data-id="${item.id}" data-focus="topic"${topicDone ? html` disabled` : ''}>${topicDone ? Q.topicDone : Q.topic}</button>
    ${item.cat === 'correction' ? html`<a class="cm-link" href="#/comments?view=corrections&id=${item.id}">${Q.correct}</a>` : ''}
  </div>`;
}

/**
 * m: { item, text, connected, drafting, wait, standard, ready, failedWhy, topicDone, inLater, comparing, compare (markup) }.
 * The text box keeps his typing: the route puts the caret back after a redraw.
 */
export function sheetView(m) {
  const { item, text = '', connected = true, drafting = false, wait = null } = m;
  const flagged = item.cat === 'flagged';
  const locked = Boolean(wait) || item.status === 'sending';
  const problem = flagged ? null : replyProblem(text, item.replyLimit);
  const button = mainButton(item, { text, connected, drafting });
  return html`<article class="cm-sheet" aria-label="${S.label}" data-sheet="${item.id}">
    <button type="button" class="cm-back" data-act="back" data-focus="back">${S.back}</button>
    ${printView(item)}
    <div class="cm-side">
      <h2 class="sr" id="cm-sheet-h" tabindex="-1">${fmt(S.wrote, { name: item.author })}. ${videoLine(item)}.</h2>
      ${quoteView(item)}
      ${flagged ? html`<p class="cm-flagnote">${fmt(item.flag === 'sensitive' ? S.flaggedSensitive : S.flaggedSpam, { platform: platformName(item) })}</p>` : html`<div class="cm-answer">
        <label for="cm-text">${S.answer}<span class="sr"> ${fmt(S.answerFor, { name: item.author })}</span></label>
        <textarea id="cm-text" rows="3" data-id="${item.id}" data-focus="text" aria-describedby="cm-help cm-counter"${lang(commentLang(text))}${locked ? html` readonly` : ''}>${text}</textarea>
        <p class="cm-counter${problem?.kind === 'over' ? ' cm-bad' : ''}" id="cm-counter">${countText(text, item.replyLimit)}</p>
        ${m.failedWhy ? html`<p class="cm-bad">${m.failedWhy}</p>` : ''}
        ${m.standard ? html`<p class="cm-warn">${S.standard}</p>` : ''}
        ${m.unsure && !locked ? html`<p class="cm-warn">${S.unsure}</p>` : ''}
        ${!locked && m.ready !== undefined && m.ready !== null ? html`<p class="cm-warn">${S.ready} <button type="button" class="cm-link" data-act="use-ready" data-id="${item.id}">${S.use}</button></p>` : ''}
        <div id="cm-help">${wait || item.sendState === 'check' ? '' : helpLine(item, { connected, problem, text })}</div>
      </div>`}
      ${wait ? waitView(wait, item.id) : item.sendState === 'check' ? checkView(item) : button ? html`<div class="cm-go"><button type="button" class="btn y cm-main" data-act="main" data-id="${item.id}" data-focus="main"${button.disabled ? html` disabled` : ''}${drafting ? html` aria-busy="true"` : ''}>${button.label}</button></div>` : ''}
      ${wait ? '' : quietView(item, m)}
      ${wait ? '' : m.compare ?? ''}
    </div>
  </article>`;
}
