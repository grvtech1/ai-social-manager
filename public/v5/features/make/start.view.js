// UI3 step 5b: "Make the whole video another way" on the Make screen. Pure: the panel's state (start.flow.js) in, markup out. Closed it is two
// buttons; open it shows one way: what it does, what it costs, and one button, which always asks first (post/ask.view.js, the safe button first).
import { html } from '../../core/html.js';
import { linked } from '../../ui/text-links.js';
import { STRINGS } from '../../strings/en.js';
import { START as S } from '../../strings/en.make-start.js';
import { ENTRY } from '../../strings/en.record.js';
import { askView } from '../post/ask.view.js';
import { notReadyView } from './not-ready.view.js';
import { offAttr } from './off.js';
import { animatedStop, chosenVoice, startSteps, startStop, voiceChoices, voiceQuestion, voiceStop } from './start.model.js';

const V = S.voice;
const A = S.animated;
const checkLink = (id) => html`<a class="btn sm" href="#/review/${encodeURIComponent(id)}">${S.steps.look}</a>`;
const planLink = (id) => html`<a class="btn sm" href="#/plan/${encodeURIComponent(id)}">${S.steps.seePlan}</a>`;
const scriptLink = (id) => html`<a class="btn sm" href="#/script/${encodeURIComponent(id)}">${S.script}</a>`;
const lineOf = (text) => html`<p class="ms-line">${linked(text)}</p>`;

const voiceOption = (v, { on, off }) => html`<label class="ms-voice${on ? ' on' : ''}"><input type="radio" name="ms-voice" value="${v.id}" data-startvoice="${v.id}"${on ? html` checked` : ''}${off ? html` disabled` : ''}><span><b>${v.name}</b><small>${v.note}</small></span></label>`;

const question = (q, busy) => askView({ name: 'ms-ask', attr: 'startask', title: q.title, lines: q.lines, keep: S.keep, confirm: q.yes, working: S.working, busy });

function stepsView(steps, { id, stopping, stopError }) {
  const rows = steps.rows.map((r) => html`<li class="ms-stage s-${r.state}"><b>${r.name}</b><span>${r.word}</span></li>`);
  const note = { plan: S.steps.planWaits, failed: S.steps.failed }[steps.note];
  const stop = steps.run ? html`<button type="button" class="btn sm" data-start="stop"${offAttr(false, stopping)}>${stopping ? S.steps.stopping : S.steps.stop}</button>` : '';
  return html`<div class="ms-steps"><h4>${S.steps.title}</h4><ol>${rows}</ol>${note ? lineOf(note) : ''}${steps.note === 'plan' ? planLink(id) : ''}${steps.note === 'review' ? checkLink(id) : ''}${stop}${stopError ? html`<p class="ms-line bad" role="alert">${S.steps.stopFailed}</p>` : ''}</div>`;
}

function voiceView(ui, state) {
  const voices = voiceChoices(ui.data.options);
  const voice = chosenVoice(voices, ui.picked);
  const steps = startSteps(ui.data.options);
  const shut = voice ? voiceStop(voice, ui.data.options) : '';
  const held = ui.ask.busy || steps?.moving === true;
  const ready = voices.filter((v) => v.ready).map((v) => voiceOption(v, { on: v.id === voice?.id, off: held || Boolean(ui.ask.asking) }));
  const go = ui.ask.asking ? question(voiceQuestion(ui.ask.asking.voice, ui.data.options, ui.data.detail), ui.ask.busy)
    : html`<button type="button" class="btn y" data-start="ask"${offAttr(false, held || !voice || shut !== '')}${shut ? html` aria-describedby="ms-shut"` : ''}>${steps ? V.again : V.go}</button>${shut ? html`<p class="ms-line warn" id="ms-shut">${shut}</p>` : ''}`;
  return html`<p class="ms-line">${V.lead}</p>${ui.data.options?.humanOnly === true ? html`<p class="ms-line warn">${linked(V.humanOnly)}</p>` : ''}
<fieldset class="ms-voices"><legend>${V.pick}</legend>${ready}</fieldset>${notReadyView(voices.filter((v) => !v.ready), (v) => html`<b class="mk-nrn">${v.name}</b>`)}
${go}${steps ? stepsView(steps, { id: state.id, stopping: ui.stopping, stopError: ui.stopError }) : ''}`;
}

function animatedView(ui, state) {
  const stop = animatedStop({ animated: ui.data.animated, detail: ui.data.detail, hasVoice: Boolean(state.voice.assetId) });
  if (stop) return html`<p class="ms-line">${A.lead}</p><p class="ms-line warn">${linked(stop)}</p>`;
  const go = ui.ask.asking ? question({ title: A.ask, lines: [A.free, A.effect], yes: A.yes }, ui.ask.busy) : html`<button type="button" class="btn y" data-start="ask">${A.go}</button>`;
  return html`<p class="ms-line">${A.lead} ${A.free}</p>${go}`;
}

function bodyView(ui, state) {
  if (ui.loading) return html`<p class="ms-line" role="status">${S.loading}</p>`;
  if (ui.error) return html`<p class="ms-line bad" role="alert">${S.loadFailed}</p><button type="button" class="btn sm" data-start="retry">${S.retry}</button>`;
  const stop = startStop({ detail: ui.data.detail, canWrite: state.canWrite, steps: startSteps(ui.data.options) });
  if (stop.code === 'finished') {
    return html`<p class="ms-line warn" id="ms-shut">${stop.text}</p><button type="button" class="btn y" data-start="ask" aria-disabled="true" aria-describedby="ms-shut">${S[ui.open].go}</button>${scriptLink(state.id)}`;
  }
  if (stop.code) return html`<p class="ms-line warn">${stop.text}</p>${stop.code === 'approved' ? checkLink(state.id) : ''}`;
  return ui.open === 'voice' ? voiceView(ui, state) : animatedView(ui, state);
}

/** ui = createStart().state(): { open: '' | 'voice' | 'animated', loading, error, data, picked, ask, stopping, stopError }. state = the Make state. */
export function startView(ui, state) {
  const way = (key, label) => html`<button type="button" class="btn sm" data-start="${key}" aria-expanded="${ui.open === key ? 'true' : 'false'}" aria-controls="ms-body"${offAttr(!state.canWrite)}>${label}</button>`;
  const { said, bad } = ui.ask;
  return html`<section class="mk-startbox" aria-labelledby="ms-h"><div class="ms-head"><h3 id="ms-h">${S.title}</h3><div class="ms-ways">${way('voice', V.open)}${way('animated', A.open)}<a class="btn sm" href="#/record/${encodeURIComponent(state.id)}">${ENTRY.make}</a></div>${state.canWrite ? '' : html`<p class="mk-why">${STRINGS.make.laptop}</p>`}</div>
<div id="ms-body">${ui.open ? bodyView(ui, state) : ''}</div><p class="ms-line${bad ? ' bad' : ''}" id="ms-say" role="status" tabindex="-1">${said}</p></section>`;
}
