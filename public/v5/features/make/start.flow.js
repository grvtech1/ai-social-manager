// UI3 step 5b: what the "Make the whole video another way" panel does. Nothing is read until he opens a way (one of the reads asks the paid voice
// service how many credits are left), nothing is started without the question, and one start is on its way at a time (post/ask.flow.js).
//   call(method, path, body) = the app's transport; reload() reads the Make screen again; showWords() opens the list of words the voice stopped on;
//   onChange(focus) draws; timers/hidden are given (tests).
// Routes, all the older look's own: GET/POST /api/content/:id/full-ai, POST /api/voice-runs/:id/cancel, GET /api/presenter/animated/status,
// POST /api/content/:id/animated-render, GET /api/content/:id.
import { START as S } from '../../strings/en.make-start.js';
import { createAsk } from '../post/ask.flow.js';
import { chosenClips, chosenVoice, clipChoices, startSteps, startStop, voiceChoices, voiceStop } from './start.model.js';

export const POLL_MS = 15_000; // the older look's own pace
const EMPTY = Object.freeze({ options: null, detail: null, animated: null });
const enc = encodeURIComponent;

export function createStart({ id, call, reload, showWords = () => {}, alive = () => true, blocked = () => false, onChange, timers = globalThis, hidden = () => false }) {
  let ui = Object.freeze({ open: '', loading: false, error: false, data: EMPTY, peek: null, picked: '', clips: '', stopping: false, stopError: false });
  let turn = 0; // the newest read wins
  let timer = null;
  const at = `/api/content/${enc(id)}`;
  const set = (patch, focus = '') => { ui = Object.freeze({ ...ui, ...patch }); if (alive()) onChange(focus); };

  async function read(way) {
    const [detail, options, animated] = await Promise.all([call('GET', at), way === 'voice' ? call('GET', `${at}/full-ai`) : null, way === 'animated' ? call('GET', '/api/presenter/animated/status') : null]);
    return Object.freeze({ detail, options, animated });
  }
  /** false = the read failed. */
  async function load({ quiet = false } = {}) {
    turn += 1;
    const mine = turn;
    if (!quiet) set({ loading: true, error: false });
    const data = await read(ui.open).catch(() => null);
    if (mine !== turn || !alive()) return true;
    if (data) set({ data, loading: false, error: false }); else if (!quiet) set({ loading: false, error: true }); // a failed look at the steps keeps the last ones
    follow();
    return data !== null;
  }
  /** While nothing is made, the three ways say what holds one back: the video and the presenter's status, both from this laptop (never the voice list, which asks the paid service). */
  async function peek() {
    if (ui.peek) return;
    const data = await read('animated').catch(() => null); // not read: the cards keep their presses and the panel says why
    if (data && alive()) set({ peek: data });
  }
  /** Something he waits for: a step of the AI voice video is moving, or other work holds the start. */
  function waiting() {
    const steps = startSteps(ui.data.options);
    return steps?.moving === true || startStop({ detail: ui.data.detail, steps }).code === 'busy';
  }
  /** While he waits, look again every 15 s; not in a hidden tab, not while a question is open. */
  function follow() {
    timers.clearTimeout(timer);
    if (!alive() || !ui.open || !waiting()) return;
    timer = timers.setTimeout(() => (hidden() || ask.state().asking ? follow() : load({ quiet: true })), POLL_MS);
  }

  const ask = createAsk({
    send: (item) => (item.way === 'voice' ? call('POST', `${at}/full-ai`, { voice: { engine: item.voice.id }, aiClips: { engine: item.clips?.id ?? null } }) : call('POST', `${at}/animated-render`, {})),
    reload: async () => { await reload(); if (!(await load({ quiet: true }))) throw new Error('not read'); }, // the answer must not point at steps that are not there
    words: (item) => ({ done: S[item.way].done, refused: S.refused, lost: S.lost, noRefresh: S.noRefresh }),
    blocked,
    onChange: (s) => { if (alive()) onChange(s.focus); },
  });

  function open(way) {
    if (ask.state().busy) return;
    ask.leave();
    const next = ui.open === way ? '' : way;
    set({ open: next, data: EMPTY, error: false, stopError: false });
    turn += 1; // an answer still on its way belongs to the panel he left
    follow();
    if (next) load();
  }
  /** From the voice row of the page: this panel with the AI voice (a second press never closes it), and the focus goes there. */
  function show() {
    if (ui.open !== 'voice') open('voice');
    if (ui.open === 'voice') onChange('panel');
  }
  function press() {
    const steps = startSteps(ui.data.options);
    if (steps?.moving || startStop({ detail: ui.data.detail, steps }).code) return undefined;
    if (ui.open === 'animated') return ask.press({ way: 'animated' });
    const voice = chosenVoice(voiceChoices(ui.data.options), ui.picked);
    return voice && !voiceStop(voice, ui.data.options) ? ask.press({ way: 'voice', voice, clips: chosenClips(clipChoices(ui.data.options), ui.clips) }) : undefined; // what he was asked about is what is sent
  }
  async function stop() {
    const run = startSteps(ui.data.options)?.run;
    if (!run || ui.stopping) return;
    set({ stopping: true, stopError: false });
    const failed = await call('POST', `/api/voice-runs/${enc(run)}/cancel`).then(() => false, () => true);
    await load({ quiet: true });
    set({ stopping: false, stopError: failed });
  }
  const ACTS = Object.freeze({ voice: () => open('voice'), animated: () => open('animated'), aivoice: show, words: () => showWords(), retry: () => load(), ask: press, stop });

  return Object.freeze({
    state: () => Object.freeze({ ...ui, ask: ask.state() }),
    act: (name) => ACTS[name]?.(),
    answer: (name) => (name === 'go' ? ask.confirm() : ask.cancel()),
    pick: (voiceId) => { if (!ask.state().asking) set({ picked: voiceId }); },
    /** 'none' or a model of the list: AI clips are asked for only by this press, never by themselves. */
    pickClips: (model) => { if (!ask.state().asking) set({ clips: model === 'none' ? '' : model }); },
    /** Escape inside the open question closes it, as Not now does. true = handled. */
    escape: () => { if (!ask.state().asking || ask.state().busy) return false; ask.cancel(); return true; },
    /** Something else started the voice again (the words he spelled): an open panel looks again. */
    refresh: async () => { if (ui.open) await load({ quiet: true }); },
    peek,
    dispose: () => timers.clearTimeout(timer),
  });
}
