// One stage of the reel's sheet (pure): what is done lies there small, the next step is large with its one button, what comes later is
// only a pencil line (the line is drawn by riso-desk.css).
import { html } from '../../core/html.js';
import { RISO as R } from '../../strings/en.riso-desk.js';
import { fmt } from '../../strings/en.js';
import { sheetUrl, videoUrl } from './riso.api.js';
import { askView } from './voice.ask.js';
import { takesView } from './takes.view.js';
import { resultOf } from './step.model.js';

const off = (busy) => (busy ? html` disabled aria-busy="true"` : '');
const fold = (key, label, body) => html`<details class="rd-fold" data-fold="${key}"><summary>${label}</summary>${body}</details>`;

/** The sheet of one drawing a line. */
export const drawings = (stepId, alt, count) => html`<a class="rd-proof" href="${sheetUrl(stepId)}" target="_blank" rel="noopener"><img src="${sheetUrl(stepId)}" alt="${alt}" decoding="async"></a>
  ${Number.isSafeInteger(count) && count > 0 ? html`<button type="button" class="link rd-browse" data-browse="${count}" aria-haspopup="dialog" hidden>${R.picturesReview.title}</button>` : ''}`;

const main = (act, label, busy) => html`<button type="button" class="btn y" data-act="${act}" data-focus="main"${off(busy)}>${label}</button>`;

/** Stop asks once before it stops. */
function stopView(next, ui) {
  if (!next.stop) return '';
  if (ui.stopAsk) {
    return html`<div class="confirm rd-stop" role="group" aria-label="${next.stopLabel}"><p>${next.stop === 'voice-stop' ? R.voiceStopAsk : next.stopLabel}</p>
<button type="button" class="btn" data-act="${next.stop}" data-focus="stop-yes"${off(ui.busy)}>${next.stop === 'voice-stop' ? R.voiceStopYes : next.stopLabel}</button>
<button type="button" class="btn" data-act="stop-no" data-focus="stop-no">${R.ask.cancel}</button></div>`;
  }
  return html`<button type="button" class="link rd-stoplink" data-act="stop-ask" data-focus="stop">${next.stopLabel}</button>`;
}

function progressView(progress) {
  if (!progress?.total) return html`<span class="rd-crank" aria-hidden="true"></span>`;
  return html`<p class="rd-small">${fmt(R.videoProgress, { done: progress.done.toLocaleString('en-US'), total: progress.total.toLocaleString('en-US') })}</p>
<progress class="rd-progress" max="${progress.total}" value="${progress.done}" aria-label="${R.videoRunning}"></progress>`;
}

const guardsView = (guards) => (guards?.length ? html`<ul class="rd-guards">${guards.filter((g) => g.ok === false || g.ok === 'warn').map((g) => html`<li class="${g.ok === false ? 'rd-bad' : 'rd-small'}">${g.detail ?? g.name}</li>`)}</ul>` : '');

/** The next step: its sentence and, on the laptop, its one button. `extra` stands between them. */
function nowView(next, ctx, extra = '') {
  const { ui, laptop } = ctx;
  const link = next.act === 'open-check' ? html`<a class="btn y" href="#/review/${encodeURIComponent(next.contentId)}" data-focus="main">${next.label}</a>` : null;
  const button = next.kind === 'press' && laptop && !ui.ask ? main(next.act, next.label, ui.busy) : '';
  return html`<p class="rd-say">${next.sentence}</p>
<div class="rd-acts">${button}${link ?? ''}${next.kind === 'blocked' && next.contentId ? html`<a class="btn" href="#/script/${encodeURIComponent(next.contentId)}">${R.backToVideo}</a>` : ''}</div>
${next.kind === 'working' ? progressView(next.progress ? ctx.progress : null) : ''}${laptop ? stopView(next, ui) : ''}${extra}`;
}

const localView = (ctx) => (ctx.laptop ? fold('local', R.local.summary, html`<div class="rd-field"><label for="rd-local">${R.local.label}</label>
<input id="rd-local" data-local data-focus="local" autocomplete="off" spellcheck="false" maxlength="64"><p class="rd-small">${R.local.help}</p>
<button type="button" class="btn" data-act="local" data-focus="local-go"${off(ctx.ui.busy)}>${R.local.button}</button></div>`) : '');

/** The finished video, or on a phone the word that it plays on the laptop. */
function playerOf(ctx) {
  const render = ctx.facts.renderNow;
  if (render?.status !== 'done') return '';
  return ctx.laptop
    ? html`<div class="rd-screen"><video controls preload="metadata" playsinline src="${videoUrl(render.id)}" aria-label="${R.videoLabel}"></video></div>`
    : html`<p class="rd-small">${R.videoPhone}</p>`;
}

// What he has to look at sits with the step it belongs to, and a newer picture takes the older one's place: so the next button stays
// on the first screen however far the reel has grown.
const BODY = Object.freeze({
  script(row, ctx) {
    const scenes = ctx.video?.version?.package?.scenes ?? [];
    const said = scenes.map((s) => String(s.narration ?? '').trim()).filter(Boolean);
    return said.length ? fold('script', R.script.show, html`<ol class="rd-script">${said.map((line) => html`<li>${line}</li>`)}</ol>`) : '';
  },
  guess(row, ctx) {
    const step = ctx.facts.guess;
    const picture = step?.status === 'done' ? drawings(step.id, R.guessAlt, resultOf(step).count) : '';
    if (row.state === 'now') return nowView(ctx.next, ctx, picture);
    return ctx.facts.pictures ? '' : picture;
  },
  voice(row, ctx) {
    const ask = ctx.ui.ask && ctx.laptop ? askView(ctx.ui.ask, ctx.ui.busy) : '';
    if (row.state === 'now') return nowView(ctx.next, ctx, html`${ask}${ctx.next.kind === 'press' && !ctx.ui.ask ? localView(ctx) : ''}`);
    // An open question stays until he answers it, also when the video passes its check meanwhile: while it is open the page offers nothing else.
    if (row.state !== 'done' || !ctx.laptop || (ctx.facts.passed && !ctx.ui.ask)) return '';
    return ctx.ui.ask ? ask : html`<button type="button" class="link" data-act="voice-ask" data-focus="voice-again">${R.voiceAgain}</button>`;
  },
  takes(row, ctx) {
    const model = ctx.takes;
    const list = model ? takesView(model, { canWrite: ctx.laptop, open: ctx.ui.open }) : '';
    const changed = model?.changed > 0 && ctx.laptop;
    if (row.state === 'now' && ctx.next.act === 'use' && changed) {
      return html`<p class="rd-say">${R.useChanged}</p><div class="rd-acts">${main('repick', R.chooseAgain, ctx.ui.busy)}</div>${list}`;
    }
    if (row.state === 'now') return nowView(ctx.next, ctx, ctx.next.act === 'use' ? list : '');
    if (row.state !== 'done' || !ctx.facts.chosen) return '';
    const shown = ctx.ui.showTakes === true;
    return html`<button type="button" class="link" data-act="show-takes" data-focus="show-takes" aria-expanded="${shown ? 'true' : 'false'}">${shown ? R.takes.close : R.takes.open}</button>
${shown ? html`${changed ? html`<p class="rd-say">${R.useChanged}</p><div class="rd-acts">${main('repick', R.chooseAgain, ctx.ui.busy)}</div>` : ''}${list}` : ''}`;
  },
  timing(row, ctx) {
    if (row.state === 'now') return nowView(ctx.next, ctx);
    const check = resultOf(ctx.facts.timed).readcheck;
    return row.state === 'done' && check?.total ? html`<p class="rd-small">${fmt(R.readcheck, { ok: check.ok, total: check.total })}</p>` : '';
  },
  pictures(row, ctx) {
    const step = ctx.facts.pictures;
    const picture = step && ['done', 'accepted'].includes(step.status) ? drawings(step.id, R.picturesAlt, resultOf(step).count) : '';
    if (row.state === 'now') return nowView(ctx.next, ctx, picture);
    return row.state === 'done' && !ctx.facts.passed ? picture : '';
  },
  video(row, ctx) {
    if (row.state === 'now') return nowView(ctx.next, ctx, playerOf(ctx));
    const again = ctx.laptop && ctx.facts.passed && !ctx.facts.sent && !ctx.next.kind.startsWith('work')
      ? html`<button type="button" class="link" data-act="render" data-focus="render-again"${off(ctx.ui.busy)}>${R.videoAgain}</button>` : '';
    return row.state === 'done' ? again : '';
  },
  send(row, ctx) {
    if (row.state === 'later') return '';
    const { next } = ctx;
    const stamp = next.kind === 'done' ? html`<span class="rd-stamp">${R.listSent}</span>` : '';
    // A video that passed its check is watched here, under the button that sends it.
    return html`${stamp}${nowView(next, ctx, html`${guardsView(next.guards)}${ctx.facts.passed ? playerOf(ctx) : ''}`)}`;
  },
});

/** The inside of one stage. */
export function rowView(row, ctx) {
  const body = BODY[row.key](row, ctx);
  return html`<h2 class="rd-name">${row.title}</h2><div class="rd-body">${row.state === 'done' && row.text ? html`<p class="rd-done">${row.text}</p>` : ''}${row.state === 'later' ? html`<span class="sr">${R.later}</span>` : body}</div>`;
}

/** The slips above the sheet: what he should know before he presses anything. */
export function slipsView({ laptop, status, warning, code, contentId, error }) {
  const slip = (text, kind = '', more = '') => html`<div class="rd-slip ${kind}" role="${kind === 'bad' ? 'alert' : 'note'}"><p>${text}</p>${more}</div>`;
  return html`${error ? slip(error, 'bad') : ''}
${laptop ? '' : slip(R.phone)}
${status && !status.workDirSet ? slip(R.noFolder, 'bad') : ''}
${status?.disk?.band && status.disk.band !== 'ok' ? slip(R.diskLow, 'old') : ''}
${warning ? slip(warning, 'old', !contentId ? '' : code === 'riso_script_changed'
    ? html`<a class="btn sm" href="#/riso/video/${encodeURIComponent(contentId)}">${R.startAgain}</a>`
    : html`<a class="btn sm" href="#/script/${encodeURIComponent(contentId)}">${R.backToVideo}</a>`) : ''}`;
}

/** A note for Claude about the drawings, kept in the reel's folder. Drawn once, so what he types stays. */
export const noteView = () => html`<details class="rd-note"><summary>${R.note.summary}</summary>
<div class="rd-field"><label for="rd-note">${R.note.label}</label><textarea id="rd-note" rows="3" maxlength="2000"></textarea>
<p class="rd-small">${R.note.help}</p><button type="button" class="btn" data-act="note">${R.note.button}</button><p class="rd-small" role="status" data-note-said></p></div></details>`;
