// The Takes screen (#/takes/<id>): his recordings of one video as strips of film on a contact sheet. Pure. No style attributes.
import { TAKES } from '../../strings/en.takes.js';
import { UP } from '../../strings/en.edit.upload.js';
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { askView, stripView } from './strip.view.js';
import { linesView } from './lines.view.js';
import { stageTrackView } from '../post/post.view.js';

const enc = encodeURIComponent;

export const loadingView = () => String(html`<div class="board-state"><span>${TAKES.loading}</span></div>`);
export const errorView = ({ message, fix }) => html`<div class="board-state" role="alert"><span><b>${message}</b> ${fix}</span><button type="button" class="btn k" data-act="retry">${TAKES.retry}</button></div>`;

export const topView = ({ title = '', lang = '', id = '', empty = false }) => html`<div class="ptop"><a class="back" href="#/videos">${icon('back', { small: true })}${TAKES.back}</a><span></span>${stageTrackView(1, { links: { 0: `#/script/${enc(id)}`, 2: `#/edit/${enc(id)}` }, ahead: true })}</div>
<div class="tk-title"><h1>${TAKES.title}</h1>${title ? html`<p class="tk-video"${lang ? html` lang="${lang}"` : ''}>${title}</p>` : ''}${empty ? '' : html`<p class="tk-intro">${TAKES.intro}</p>`}</div>`;

/** What needs him or is happening: running work, a failed job, an old choice, a choice not yet in the video. */
function notices(model, ui) {
  const { work, choice } = model;
  const disabled = ui.busy ? html` disabled` : '';
  const main = (act, label, cls = 'btn k') => html`<button type="button" class="${cls}" data-act="${act}" data-focus="${act}"${disabled}>${label}</button>`;
  const approved = model.approved ? TAKES.approvedToo : '';
  const dropped = model.editsDropped ? TAKES.askChooseDrops : '';
  const ask = (kind) => (kind === 'choose'
    ? askView(ui, { text: choice.first ? TAKES.askChooseFirst : TAKES.askChoose, yes: TAKES.askChooseYes, no: TAKES.askChooseNo, extra: [dropped, approved].filter(Boolean).join(' ') })
    : askView(ui, { text: TAKES.askJoin, yes: TAKES.askJoinYes, no: TAKES.askJoinNo, extra: approved }));
  const rows = [
    work ? html`<div class="tk-slip work"><p><b>${work.text}</b> ${work.note} ${work.where}</p>${work.start ? html`<button type="button" class="btn sm" data-act="start" data-focus="start"${disabled}>${UP.start}</button>` : ''}${work.stop ? html`<button type="button" class="btn sm" data-act="stop" data-job="${work.stop}" data-focus="stop"${disabled}>${TAKES.stop}</button>` : ''}</div>` : '',
    ...model.failed.map((text) => html`<div class="tk-slip bad"><p>${text}</p></div>`),
    model.firstEdit ? html`<div class="tk-slip old"><p><b>${TAKES.firstEdit}</b> ${TAKES.firstEditWhere}</p></div>` : '',
    choice ? html`<div class="tk-slip old"><p><b>${choice.text}</b></p>${ui.ask?.kind === 'choose' ? ask('choose') : choice.first ? main('choose', TAKES.chooseFirst, 'btn sm') : main('choose', TAKES.choose)}</div>` : '',
    model.notInVideo ? html`<div class="tk-slip old"><p><b>${TAKES.notInVideo}</b></p>${ui.ask?.kind === 'join' ? ask('join') : main('join', TAKES.join, choice && !choice.first ? 'btn sm' : 'btn k')}</div>` : '',
    model.missing && !model.lines ? html`<div class="tk-slip old"><p><b>${model.missing}</b></p><a class="btn sm" href="#/record/${enc(ui.id)}">${TAKES.record}</a></div>` : '',
    model.older ? html`<div class="tk-slip"><p>${model.older}</p></div>` : '',
  ].filter(Boolean);
  const said = ui.said && !ui.said.take ? html`<p class="tk-said-line ${ui.said.tone}">${ui.said.text}</p>` : '';
  return html`${rows}${said}`;
}

// His videos from the phone: opens the shared part on its own sheet (takes.route.js).
const addButton = (ui, size = '') => (ui.adding ? '' : html`<button type="button" class="btn${size}" data-act="add" data-focus="add">${TAKES.add}</button>`);

const ways = (model, ui) => {
  const waiting = Boolean((model.choice && !model.choice.first) || model.notInVideo);
  return html`<div class="tk-ways"><a class="btn ${waiting || ui.adding ? 'sm' : 'k'}" href="#/edit/${enc(ui.id)}">${TAKES.edit}${icon('arrow', { small: true })}</a><a class="btn sm" href="#/record/${enc(ui.id)}">${TAKES.record}</a>${addButton(ui, ' sm')}</div>`;
};

export function bodyView(model, ui) {
  if (!model.strips.length) return html`${notices(model, ui)}<div class="tk-empty"><p><b>${TAKES.empty}</b> ${TAKES.emptyNext}</p><a class="btn${ui.adding ? '' : ' k'}" href="#/record/${enc(ui.id)}">${TAKES.recordFirst}</a>${addButton(ui)}</div>`;
  const sheet = html`<ol class="tk-sheet">${model.strips.map((s) => stripView(s, model, ui))}</ol>`;
  const lines = linesView(model.lines, ui);
  // The takes stand first, so one is in the first screen of a phone; the lines table does when a line has no take (the thing to act on).
  return html`${notices(model, ui)}${ways(model, ui)}${model.lines?.missing ? html`${lines}${sheet}` : html`${sheet}${lines}`}`;
}
