// Polish round: while nothing of the video is made, the first question is how to make it. Pure: the Make state and, when they are
// read, the video's answer and the presenter's status in; the three ways out, the one the script was written for first.
// What holds a way back is the rule of its own start panel (start.model.js): the card only says it before the press.
import { STRINGS, fmt } from '../../strings/en.js';
import { START as S } from '../../strings/en.make-start.js';
import { WAYS as W } from '../../strings/en.make-ways.js';
import { hasActiveShot, readout } from './board.model.js';
import { animatedStop, startStop } from './start.model.js';

/** No shot is ready and none is being made. */
export const nothingStarted = (state) => (state.lines?.length ?? 0) > 0 && !hasActiveShot(state) && readout(state).ready === 0;

const KEYS = Object.freeze(['record', 'voice', 'animated']);
const fitting = (state) => (state.presenter === 'animated' ? 'animated' : state.madeAs === 'face' ? 'record' : 'voice');
const enc = encodeURIComponent;

/** Why the video itself takes no new start, as { stop, lead }, or null. Work that is under way does not hide a press: the panel shows where it is. */
function held(state, detail) {
  if (!state.canWrite) return { stop: STRINGS.make.laptop, lead: null };
  if (!detail) return null; // not read yet: the panel says it on the press
  const { code, text } = startStop({ detail });
  if (!code || code === 'busy') return null;
  const lead = { approved: { label: S.steps.look, href: `#/review/${enc(state.id)}` }, finished: { label: S.script, href: `#/script/${enc(state.id)}` } }[code] ?? null;
  return { stop: text, lead };
}

function animatedHeld(state, { detail, animated }) {
  const video = held(state, detail);
  if (video || !detail || !animated) return video;
  const stop = animatedStop({ animated, detail, hasVoice: Boolean(state.voice.assetId) });
  if (!stop || stop === S.busy) return null;
  return { stop, lead: stop === S.animated.noVoice ? { label: W.animated.recordVoice, href: `#/record/${enc(state.id)}` } : null };
}

const BUILD = Object.freeze({
  record: (state) => ({ ...W.record, cost: state.seconds > 0 ? fmt(W.record.cost, { s: Math.round(state.seconds) }) : W.record.free, img: '/v5/looks/face.jpg', href: `#/record/${enc(state.id)}`, act: null, stop: '', lead: null }),
  voice: (state, read) => {
    const block = held(state, read.detail);
    return { ...W.voice, img: '/v5/looks/scr.jpg', href: null, act: block ? null : 'voice', stop: block?.stop ?? '', lead: block?.lead ?? null };
  },
  animated: (state, read) => {
    const block = animatedHeld(state, read);
    return { ...W.animated, cost: S.animated.free, img: '/v5/look/me.webp', href: null, act: block ? null : 'animated', stop: block?.stop ?? '', lead: block?.lead ?? null };
  },
});

/**
 * [{ key, name, what, cost, go, img, href | act (the press), stop, lead { label, href }, fits, main }]. `main` = the one black
 * button: the first card that has something to press.
 */
export function chooseCards(state, { detail = null, animated = null } = {}) {
  const fit = fitting(state);
  const list = [fit, ...KEYS.filter((k) => k !== fit)].map((key) => ({ key, fits: key === fit, ...BUILD[key](state, { detail, animated }) }));
  const main = list.findIndex((c) => c.href || c.act || c.lead);
  return Object.freeze(list.map((c, i) => Object.freeze({ ...c, main: i === main })));
}
