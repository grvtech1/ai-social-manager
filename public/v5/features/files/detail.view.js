// UI3 "Your files": one file lifted out of the drawer (the inside of a <dialog>): it can be seen or heard, says whose it
// is and where it is used, takes his "I looked", and offers Delete only when nothing uses it.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { fmt } from '../../strings/en.js';
import { FILES as F } from '../../strings/en.files.js';
import { PRIVATE as P, REPLACE as R } from '../../strings/en.files-more.js';
import { canSayLooked, dayText, elsewhereLink, kindName, lengthText, nameOf, previewOf, rightText, usedRows } from './files.model.js';
import { lookedThrough } from './private.model.js';
import { privateSummaryView } from './private.view.js';
import { replaceLinks } from './replace.model.js';

const S = F.sheet;

/** The player or the picture. It is drawn once per file, so a press elsewhere does not restart it. */
export function previewView(item) {
  const shows = previewOf(item);
  if (shows === 'image') return html`<img src="${item.url}" alt="${fmt('{kind}: {name}', { kind: kindName(item), name: nameOf(item) })}">`;
  if (shows === 'video') return html`<video src="${item.url}" controls preload="metadata" playsinline aria-label="${nameOf(item)}"></video>`;
  if (shows === 'audio') return html`<audio src="${item.url}" controls preload="metadata" aria-label="${nameOf(item)}"></audio>`;
  return html`<p class="fl-gone">${item.missing ? S.missing : S.noPreview}</p>${item.missing && item.usedIn.length ? html`<p class="fl-help">${S.missingUsed}</p>` : ''}`;
}

const fact = (label, value) => (value ? html`<div><dt>${label}</dt><dd>${value}</dd></div>` : '');

function factsView(item) {
  const link = item.video ? html`<a class="link" href="#/edit/${encodeURIComponent(item.video.id)}">${item.video.title || S.untitled}</a>` : '';
  return html`<dl class="fl-facts">${fact(S.what, kindName(item))}${fact(S.added, dayText(item.addedAt))}${fact(S.length, lengthText(item.seconds))}
${fact(S.whose, rightText(item))}${fact(S.license, item.license)}${fact(S.credit, item.credit)}${fact(S.madeFor, link)}</dl>`;
}

function usedView(item) {
  const rows = usedRows(item.usedIn);
  return html`<div class="fl-used"><h3>${S.usedTitle}</h3>${rows.length
    ? html`<ul>${rows.map((row) => html`<li><a class="link" href="${row.href}">${row.text}</a></li>`)}</ul>`
    : html`<p>${S.usedNowhere}</p>`}</div>`;
}

function lookView(item, ui) {
  if (!item.needsLook || item.missing) return '';
  if (item.checked) return html`<div class="fl-look done">${icon('check', { small: true })}<p>${F.look.done}</p></div>`;
  // A screen recording: not while the app is still looking through it, and said plainly when the app never finished.
  const code = item.kind === 'screen_recording' && ui.scan !== undefined ? ui.scan?.code ?? 'asking' : '';
  const held = code === 'asking' || code === 'running';
  const played = canSayLooked(item, ui);
  const ready = played && !held;
  const note = held ? P.wait : code === 'found' ? P.alsoCopy : code && !lookedThrough(code) ? P.onlyYou : '';
  return html`<div class="fl-look"><h3>${F.look.title}</h3><p id="fl-look-ask">${F.look.ask}</p>${note ? html`<p class="fl-look-note">${note}</p>` : ''}
<button type="button" class="btn" data-act="looked" data-focus="looked" aria-describedby="fl-look-ask"${ready && ui.busy !== 'looked' ? '' : html` aria-disabled="true"`}>${ui.busy === 'looked' ? F.look.saving : F.look.press}</button>
${played || held ? '' : html`<p class="fl-help">${F.look.playFirst}</p>`}</div>`;
}

/** Delete: offered only when nothing uses it; the second press names the file. */
function deleteView(item, ui) {
  const away = elsewhereLink(item);
  const open = away ? html`<a class="btn" href="${away.href}">${away.text}</a>` : '';
  if (item.usedIn.length) return html`<div class="fl-del"><p>${S.usedSoKept}</p>${open}</div>`;
  if (!item.canDelete) return html`<div class="fl-del"><p>${S.elsewhere}</p>${open}</div>`;
  if (!ui.asking) return html`<div class="fl-del"><button type="button" class="btn" data-act="ask-delete" data-focus="ask-delete">${F.del.start}</button></div>`;
  const busy = ui.busy === 'delete';
  return html`<div class="fl-del ask" role="group" aria-labelledby="fl-del-q"><p id="fl-del-q">${fmt(F.del.ask, { name: nameOf(item) })}</p>
<div class="fl-del-acts"><button type="button" class="btn" data-act="keep" data-focus="keep">${F.del.no}</button>
<button type="button" class="btn danger" data-act="delete" data-focus="delete"${busy ? html` aria-busy="true" aria-disabled="true"` : ''}>${busy ? F.del.working : fmt(F.del.yes, { name: nameOf(item) })}</button></div></div>`;
}

export const detailHeadView = (item) => html`<div class="fl-dhead"><h2 id="fl-dh">${nameOf(item)}</h2><button type="button" class="btn sm" data-act="close" data-focus="close">${icon('close', { small: true })}${S.close}</button></div>`;

/** A missing file that a video uses: the way to put another one in its place. */
function replaceView(item) {
  const links = replaceLinks(item);
  return links.length ? html`<div class="fl-swap">${links.map((link) => html`<a class="btn y" href="${link.href}">${fmt(R.link, { video: link.title })}</a>`)}</div>` : '';
}

const scanView = (item, ui) => (item.kind === 'screen_recording' && !item.missing && ui.scan !== undefined ? privateSummaryView(ui.scan) : '');

/** ui = { played, shown, asking, busy: '' | 'looked' | 'delete', problem, scan: a screen recording's verdict, null while asked } */
export const detailBodyView = (item, ui) => html`${factsView(item)}${usedView(item)}${replaceView(item)}${scanView(item, ui)}${lookView(item, ui)}${ui.problem ? html`<p class="fl-problem" role="alert">${ui.problem}</p>` : ''}${deleteView(item, ui)}`;

export const DIALOG = html`<dialog class="fl-dlg" id="fl-dlg" aria-labelledby="fl-dh"><div id="fl-dhead"></div><div class="fl-dmain"><div class="fl-preview" id="fl-preview"></div><div id="fl-dbody"></div></div><p class="sr" id="fl-dsay" role="status"></p></dialog>`;
