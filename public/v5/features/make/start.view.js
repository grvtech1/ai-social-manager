// UI3 step 5b: starting a whole video from Make (three prints while nothing is made, then "Make the whole video another way"). Pure: the panel's state (start.flow.js) in, markup out. Closed it is two
// buttons; open it shows one way: what it does, what it costs, and one button, which always asks first (post/ask.view.js, the safe button first).
import { html } from '../../core/html.js';
import { linked } from '../../ui/text-links.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { settings as SETTINGS } from '../../strings/en.settings.js';
import { START as S } from '../../strings/en.make-start.js';
import { ENTRY } from '../../strings/en.record.js';
import { askView } from '../post/ask.view.js';
import { notReadyView } from './not-ready.view.js';
import { leftWords } from '../../core/kaggle-words.js';
import { offAttr } from './off.js';
import { chooseCards, nothingStarted } from './choose.model.js';
import { chooseView } from './choose.view.js';
import { animatedStop, chosenClips, chosenVoice, clipChoices, startSteps, startStop, stopOf, voiceChoices, voiceQuestion, voiceStop } from './start.model.js';

const V = S.voice;
const A = S.animated;
const checkLink = (id, cls = 'btn sm') => html`<a class="${cls}" href="#/review/${encodeURIComponent(id)}">${S.steps.look}</a>`;
const planLink = (id, cls = 'btn sm') => html`<a class="${cls}" href="#/plan/${encodeURIComponent(id)}">${S.steps.seePlan}</a>`;
const scriptLink = (id) => html`<a class="btn sm" href="#/script/${encodeURIComponent(id)}">${S.script}</a>`;
const lineOf = (text) => html`<p class="ms-line">${linked(text)}</p>`;

const voiceOption = (v, { on, off }) => html`<label class="ms-voice${on ? ' on' : ''}"><input type="radio" name="ms-voice" value="${v.id}" data-startvoice="${v.id}"${on ? html` checked` : ''}${off ? html` disabled` : ''}><span><b>${v.name}</b><small>${v.note}</small></span></label>`;

/** AI clips too, or none: the same kind of list, with the Kaggle minutes on every choice. Nothing to choose = one line that says why. */
function clipsView(choices, picked, off) {
  if (!choices) return '';
  if (choices.why) return html`<div><b>${S.clips.pick}</b>${lineOf(choices.why)}</div>`;
  const option = (c) => html`<label class="ms-voice${c.id === picked ? ' on' : ''}"><input type="radio" name="ms-clips" value="${c.id || 'none'}" data-startclips="${c.id || 'none'}"${c.id === picked ? html` checked` : ''}${off ? html` disabled` : ''}><span><b>${c.name}</b><small>${c.note}</small></span></label>`;
  return html`<div><fieldset class="ms-voices"><legend>${S.clips.pick}</legend>${choices.list.map(option)}</fieldset><p class="ms-line">${leftWords(choices.left)} ${S.clips.lead}</p></div>`;
}

const question = (q, busy) => askView({ name: 'ms-ask', attr: 'startask', title: q.title, lines: q.lines, keep: S.keep, confirm: q.yes, working: S.working, busy });

/** What stopped, first thing in the panel: the step, why, what it means, and the one way on. "Start again" has no button here: it is the panel's own, below. */
function stoppedView(stop, id, quiet) {
  if (!stop) return '';
  const button = { words: html`<button type="button" class="btn${quiet ? '' : ' y'}" data-start="words">${S.stopped.words}</button>`, plan: planLink(id, 'btn y'), check: checkLink(id, 'btn y'), again: '' }[stop.go];
  const jobs = stop.log ? html` <a class="tlink" href="#/settings/operations?field=jobs">${S.stopped.jobs}</a>` : '';
  return html`<div class="ms-stopped"><h4>${stop.title}</h4><p>${stop.why}${jobs}</p><p>${linked(stop.means)}</p>${button}</div>`;
}

function stepsView(steps, { id, stopping, stopError }) {
  const rows = steps.rows.map((r) => html`<li class="ms-stage s-${r.state}"><b>${r.name}</b><span>${r.word}</span></li>`);
  const stop = steps.run ? html`<button type="button" class="btn sm" data-start="stop"${offAttr(false, stopping)}>${stopping ? S.steps.stopping : S.steps.stop}</button>` : '';
  return html`<div class="ms-steps"><h4>${S.steps.title}</h4><ol>${rows}</ol>${steps.note === 'plan' ? html`${lineOf(S.steps.planWaits)}${planLink(id)}` : ''}${steps.note === 'review' ? checkLink(id) : ''}${stop}${stopError ? html`<p class="ms-line bad" role="alert">${S.steps.stopFailed}</p>` : ''}</div>`;
}

function voiceView(ui, state) {
  const voices = voiceChoices(ui.data.options);
  const voice = chosenVoice(voices, ui.picked);
  const steps = startSteps(ui.data.options);
  const shut = voice ? voiceStop(voice, ui.data.options) : '';
  const stop = stopOf(ui.data.options, ui.data.detail);
  const held = ui.ask.busy || steps?.moving === true;
  const ready = voices.filter((v) => v.ready).map((v) => voiceOption(v, { on: v.id === voice?.id, off: held || Boolean(ui.ask.asking) }));
  const clips = clipChoices(ui.data.options);
  const go = ui.ask.asking ? question(voiceQuestion(ui.ask.asking.voice, ui.data.options, ui.data.detail, ui.ask.asking.clips), ui.ask.busy)
    : html`<button type="button" class="btn${stop && stop.go !== 'again' ? '' : ' y'}" data-start="ask"${offAttr(false, held || !voice || shut !== '')}${shut ? html` aria-describedby="ms-shut"` : ''}>${steps ? V.again : V.go}</button>${shut ? html`<p class="ms-line warn" id="ms-shut">${shut}</p>` : ''}`;
  return html`${stoppedView(stop, state.id, ui.quiet)}<p class="ms-line">${V.lead}</p>${ui.data.options?.humanOnly === true ? html`<p class="ms-line warn">${linked(fmt(V.humanOnly, { rules: SETTINGS.groups.rules }))}</p>` : ''}
<div class="ms-choose"><div><fieldset class="ms-voices"><legend>${V.pick}</legend>${ready}</fieldset>${notReadyView(voices.filter((v) => !v.ready), (v) => html`<b class="mk-nrn">${v.name}</b>`)}</div>${clipsView(clips, chosenClips(clips, ui.clips)?.id ?? '', held || Boolean(ui.ask.asking))}</div>
${go}${steps ? stepsView(steps, { id: state.id, stopping: ui.stopping, stopError: ui.stopError }) : ''}`;
}

function animatedView(ui, state) {
  const stop = animatedStop({ animated: ui.data.animated, detail: ui.data.detail, hasVoice: Boolean(state.voice.assetId) });
  if (stop) return html`<p class="ms-line">${A.lead}</p><p class="ms-line warn">${linked(stop)}</p>${stop === A.notSetUp ? html`<p class="ms-line">${A.needs}</p>` : ''}${stop === A.noVoice ? html`<button type="button" class="btn sm" data-start="voice">${V.open}</button>` : ''}`;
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

/** The open way, and what the app answered to a press. */
const slot = (ui, state) => html`<div id="ms-body" tabindex="-1"${ui.open ? html` role="group" aria-label="${S[ui.open].open}"` : ''}>${ui.open ? bodyView(ui, state) : ''}</div><p class="ms-line${ui.ask.bad ? ' bad' : ''}" id="ms-say" role="status" tabindex="-1">${ui.ask.said}</p>`;

/**
 * ui = createStart().state(): { open: '' | 'voice' | 'animated', loading, error, data, peek, picked, clips, ask, stopping, stopError }. state = the Make state.
 * unfolded = the fold stood open at the last draw: it stays open when he closes a way inside it.
 * While nothing is made: the three ways as prints, under the head's question. After that: one folded line under the shots,
 * open while a way is in use or the app has just answered a press.
 */
export function startView(ui, state) {
  if (nothingStarted(state)) {
    const read = { detail: ui.data.detail ?? ui.peek?.detail ?? null, animated: ui.data.animated ?? ui.peek?.animated ?? null };
    return html`<section class="mk-choose" aria-labelledby="mk-how">${chooseView(chooseCards(state, read), ui.open || (ui.quiet ? 'words' : ''))}<div class="mk-slip${ui.open ? ' open' : ''}">${slot(ui, state)}</div></section>`;
  }
  const way = (key, label) => html`<button type="button" class="btn sm" data-start="${key}" aria-expanded="${ui.open === key ? 'true' : 'false'}" aria-controls="ms-body"${offAttr(!state.canWrite)}>${label}</button>`;
  return html`<details class="mk-startbox"${ui.open || ui.ask.said || ui.unfolded ? html` open` : ''}><summary><h3 id="ms-h">${S.title}</h3></summary><div class="ms-head"><div class="ms-ways" role="group" aria-labelledby="ms-h">${way('voice', V.open)}${way('animated', A.open)}<a class="btn sm" href="#/record/${encodeURIComponent(state.id)}">${ENTRY.make}</a></div>${state.canWrite ? '' : html`<p class="mk-why">${STRINGS.make.laptop}</p>`}</div>
${slot(ui, state)}</details>`;
}
