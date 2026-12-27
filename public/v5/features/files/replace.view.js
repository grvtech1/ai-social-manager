// UI3 "Your files": another file in the place of one that is missing in a video (#/files?replace=<file>&video=<video>).
// Pure HTML: the ones that fit, then, folded, the ones that do not and why, in plain words.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { fmt } from '../../strings/en.js';
import { FILES as F } from '../../strings/en.files.js';
import { REPLACE as R } from '../../strings/en.files-more.js';
import { dayText, lengthText, previewOf } from './files.model.js';
import { addable, whereElse, whyText } from './replace.model.js';

export const REPLACE_DIALOG = html`<dialog class="fl-dlg fl-repdlg" id="fl-repdlg" aria-labelledby="fl-rep-h"><div class="fl-dhead"><h2 id="fl-rep-h">${R.title}</h2><button type="button" class="btn sm" data-rep="close" data-focus="rep:close">${icon('close', { small: true })}${R.close}</button></div>
<div id="fl-repbody"></div><p class="sr" id="fl-repsay" role="status"></p></dialog>`;

const nameOf = (file) => file.name || F.unnamed;
const videoName = (video) => video.title || R.untitled;

function face(choice) {
  const shows = previewOf(choice);
  if (shows === 'image') return html`<img src="${choice.url}" alt="" loading="lazy" decoding="async">`;
  if (shows === 'video') return html`<video src="${choice.url}" controls preload="metadata" playsinline aria-label="${nameOf(choice)}"></video>`;
  if (shows === 'audio') return html`<audio src="${choice.url}" controls preload="metadata" aria-label="${nameOf(choice)}"></audio>`;
  return '';
}

const about = (file) => [F.kind[file.kind] ?? file.kind, lengthText(file.seconds), dayText(file.addedAt)].filter(Boolean).join(' · ');

function fitView(choice, busy) {
  return html`<li class="fl-fit">${face(choice)}<p class="fl-fit-name">${nameOf(choice)}</p><p class="fl-help">${about(choice)}</p>
<button type="button" class="btn" data-use="${choice.id}" data-focus="use:${choice.id}" aria-label="${fmt(R.useHeard, { name: nameOf(choice) })}" aria-describedby="fl-rep-before"${busy ? html` aria-disabled="true"` : ''}${busy === choice.id ? html` aria-busy="true"` : ''}>${busy === choice.id ? R.using : R.use}</button></li>`;
}

/** The ways to get a file that fits, for this sort of file. */
function waysView(data, main) {
  const kind = data.missing.kind;
  const style = main ? 'btn y' : 'btn';
  if (addable(kind)) return html`<button type="button" class="${style}" data-rep="add" data-focus="rep:add">${icon('upload')}${R.add}</button>`;
  if (kind === 'stock_video') return html`<button type="button" class="${style}" data-rep="clip" data-focus="rep:clip">${R.clip}</button>`;
  const away = whereElse(data);
  return html`<a class="${style}" href="${away.href}">${away.text}</a>`;
}

/** data = GET /api/files/replace (null while read). ui = { busy: id, problem, done: the new file's name, failed, note }. */
export function replaceBodyView(data, ui) {
  if (!data) {
    return ui.failed
      ? html`<div class="fl-rep-text"><p class="fl-problem" role="alert">${fmt(R.loadFailed, { why: ui.failed })}</p><button type="button" class="btn" data-rep="retry" data-focus="rep:retry">${R.retry}</button></div>`
      : html`<p class="fl-rep-text fl-working">${R.loading}</p>`;
  }
  const edit = `#/edit/${encodeURIComponent(data.video.id)}`;
  if (ui.done) {
    return html`<div class="fl-rep-text"><p class="fl-rep-done" tabindex="-1">${fmt(R.done, { new: ui.done, old: nameOf(data.missing) })}</p><a class="btn y" href="${edit}">${R.openEdit}</a></div>`;
  }
  const head = html`<p class="fl-rep-lead">${fmt(R.missing, { name: nameOf(data.missing), video: videoName(data.video) })}</p>`;
  if (data.problem) return html`<div class="fl-rep-text"><p>${R.problems[data.problem]}</p><a class="btn" href="${edit}">${R.openEdit}</a></div>`;
  const usable = data.choices.filter((c) => !c.why);
  const fits = usable.filter((c) => !c.unsure);
  const unsure = usable.filter((c) => c.unsure);
  const others = data.choices.filter((c) => c.why);
  return html`<div class="fl-rep-text">${head}${ui.note ? html`<p class="fl-got">${ui.note}</p>` : ''}${ui.problem ? html`<p class="fl-problem" role="alert">${ui.problem}</p>` : ''}
${usable.length ? html`<p class="fl-help" id="fl-rep-before">${R.before}</p>` : ''}${fits.length ? html`<h3>${R.fits}</h3>` : html`<p>${R.noneFit}</p>`}</div>
${fits.length ? html`<ul class="fl-fits">${fits.map((choice) => fitView(choice, ui.busy))}</ul>` : ''}
${unsure.length ? html`<div class="fl-rep-text"><h3>${R.unsure}</h3><p class="fl-help">${R.unsureHelp}</p></div><ul class="fl-fits">${unsure.map((choice) => fitView(choice, ui.busy))}</ul>` : ''}
<div class="fl-rep-ways">${waysView(data, !usable.length)}</div>
${others.length ? html`<details class="fl-others"><summary>${others.length === 1 ? R.otherOne : fmt(R.others, { n: others.length })}</summary><ul>${others.map((c) => html`<li><b>${nameOf(c)}</b> <span>${whyText(c, data)}</span></li>`)}</ul></details>` : ''}`;
}
