// R5 P3a (plan 3): the prompt text for "Suggest edits". The system text is fixed. Everything that came from him or his
// recording (request, script, words, captions) sits inside an untrusted wrapper, the same style as the AI Edit chat, so
// it is data and never an instruction, and so the call counts as private for the egress guard. No feedback, setting,
// secret, address, path or image is ever added here: the text is made from the inputs of inputs.js only.
import { UNTRUSTED_RULE, untrusted } from '../../ai/untrusted.js';
import { MAX_ITEMS, MAX_WORDS } from './policy.js';

const MAX_ATTEMPT = 20;

// trim.atWord is not offered: it hides whole sentences from the line finder, so its cut is not the one he sees in Edit.
// Moving a point is offered only when the caller says the recording's order is free (policy.js movesAllowed): a recording
// whose picture and voice must stay in order never even hears that a point can move.
const systemText = (moves) => [
  'You suggest edits to a short talking-head video, on the creator\'s request. You only suggest: nothing you write is applied until he accepts it.',
  `Answer with JSON only: {"items":[{"cmd":{...},"why":"..."}],"reply":"..."}. At most ${MAX_ITEMS} items. "why" is one short plain sentence, no links, markup or file names. "reply" is one short sentence for him.`,
  'Each "cmd" is exactly one of these, and nothing else exists:',
  '- {"type":"line.decision","lineId":"l3","decision":"drop"|"leave"|null} - "drop" leaves a spoken script line out, "leave" accepts that a missing line stays out, null undoes the choice;',
  '- {"type":"take.exclude","takeId":"t1","firstWord":12,"lastWord":14} - cuts spoken words inside a sentence, by the W numbers listed for the take; to leave a whole sentence out use line.decision "drop";',
  '- {"type":"caption.override","cueIndex":3,"text":"..."} - corrects the SPELLING of one caption (C number); never reword it, never change a number;',
  '- {"type":"scene.layout","sceneId":"p2","layout":"face"|"split"|"cutaway"} - where a point plays;',
  '- {"type":"pace.set","speed":1.03} - from 1 to 1.05;',
  '- {"type":"pauses.set","face":0.9,"broll":1} - from 0.6 to 1.4, at least one of the two;',
  '- {"type":"music.set","volumeDb":-24} - from -60 to 0;',
  `- {"type":"sfx.set","enabled":true,"volumeDb":-18} - at least one of the two${moves ? ';' : '.'}`,
  ...(moves ? ['- {"type":"point.move","sceneId":"p3","toIndex":2} - toIndex counts from 0.'] : []),
  'Rules:',
  '- Use only the short names shown (p1, l2, t1) and the numbers listed (W, C, sceneIndex). Never invent a name or a number.',
  `- Never ${moves ? 'cut, trim or move' : 'cut or trim'} the hook (the first point) or the closing call to action. Cut at most a quarter of the spoken time in all.`,
  '- Never change what he says. Keep every number and every meaning.',
  '- Never publish, approve, schedule, delete, change settings, or touch files, music tracks or accounts.',
  '- If the request cannot be done with the changes above, answer {"items":[],"reply":"..."} and say why in the reply.',
  UNTRUSTED_RULE,
].join('\n');

const seconds = (ms) => ms / 1000;

function scriptText({ points, lines }) {
  const pointLine = (p) => `POINT ${p.alias} (sceneIndex ${p.sceneIndex}, ${p.role}, shows ${p.layout}${p.take ? `, spoken in ${p.take} from ${p.from} to ${p.to} s` : ''}): ${p.narration}`;
  const lineLine = (l) => `LINE ${l.alias} (${l.point}, ${l.status}): ${l.text}`;
  return [...points.map(pointLine), ...lines.map(lineLine)].join('\n');
}

const wordsText = ({ takes }) => takes.map((t) => [`TAKE ${t.alias}: ${t.total} words, ${t.shown} listed (W number, word, seconds)`, ...t.words.map((w) => `W${w.i} ${w.text} ${w.start}-${w.end}`)].join('\n')).join('\n');
const captionsText = ({ cues }) => cues.map((c) => `C${c.i} ${seconds(c.startMs)}-${seconds(c.endMs)} s: ${c.text}`).join('\n');

function nowText({ state, truncated }) {
  const sfx = state.sfxEnabled === null ? 'unknown' : `${state.sfxEnabled ? 'on' : 'off'}${state.sfxVolumeDb === null ? '' : ` at ${state.sfxVolumeDb} dB`}`;
  const notes = [truncated.words && `only the first ${MAX_WORDS} words are listed`, truncated.cues && 'only the first captions are listed', truncated.lines && 'only the first script lines are listed'].filter(Boolean);
  return [`NOW: pace ${state.pace}x; pauses face ${state.pauseFace}x, broll ${state.pauseBroll}x; music ${state.musicVolumeDb === null ? 'unknown' : `${state.musicVolumeDb} dB`}; sound effects ${sfx}.`, ...notes.map((n) => `NOTE: ${n}.`)].join('\n');
}

/**
 * { system, user } for the free AI, from the inputs of buildInputs. `attempt` (1-20) is the creator's "try again" count:
 * it changes the text, so the AI cache does not hand back the answer he just refused.
 */
export function buildPrompt(inputs, { attempt = 1 } = {}) {
  const n = Math.min(MAX_ATTEMPT, Math.max(1, Math.trunc(Number(attempt)) || 1));
  const user = [
    untrusted('request', {}, inputs.request),
    untrusted('transcript', { kind: 'script' }, scriptText(inputs)),
    untrusted('transcript', { kind: 'words' }, wordsText(inputs)),
    untrusted('transcript', { kind: 'captions' }, captionsText(inputs)),
    nowText(inputs),
    ...(n > 1 ? [`ATTEMPT ${n}`] : []),
  ].join('\n\n');
  return { system: systemText(inputs.moveAllowed === true), user };
}
