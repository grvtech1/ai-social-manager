// UI3, Script screen: "Two new scripts" beside the one he has, the rules. Pure. Two free AIs each write the whole script anew from the topic and its
// facts (an AI compare of the task "script"). Three scripts share no line numbers, so what is the same is found by the words, never by the place.
import { fmt } from '../../strings/en.js';
import { OLD as O, TWO as T, WAYS as W } from '../../strings/en.script-tries.js';
import { noAnswer, notesOf } from './compare.model.js';
import { againstLines } from './diff.model.js';
import { shutReason } from './versions.model.js';

const NOTES = 3; // remarks shown on one sheet

/** ui.two with nothing open. take: the label whose question is open; asked: what that question said ({ versionId, approval }). */
export const TWO_QUIET = Object.freeze({ phase: '', plan: null, run: null, take: null, asked: null, busy: false, error: '', toEdit: '', message: '' });

/** Offered while the script may still be replaced: at the laptop, and not on a finished file or a video that is posted, on its way or cancelled. */
export const mayCompare = (state) => Boolean(state.video) && state.canWrite && !state.video.finished && !shutReason(state);

const sizeOf = (lines) => fmt(T.size, { lines: lines.length, words: lines.join(' ').split(/\s+/).filter(Boolean).length });

/** The sheets, side by side: { mine: { size, lines }, news: [{ label, n, name, size, lines ([{ kind, parts }]), facts, notes, error }] }. */
export function sheetsOf(run, state) {
  const mine = state.lines.map((l) => l.narration);
  const news = (run?.entries ?? []).map((e, i) => {
    const lines = e.outcome === 'ok' && Array.isArray(e.preview?.lines) ? e.preview.lines.map((l) => String(l ?? '').trim()).filter(Boolean) : [];
    const outside = Number.isInteger(e.factProblems) ? e.factProblems : 0;
    return Object.freeze({
      label: e.label, n: i + 1, name: String(e.preview?.title ?? ''), size: sizeOf(lines), lines: againstLines(lines, mine),
      facts: outside === 1 ? T.outsideOne : outside ? fmt(T.outsideMany, { n: outside }) : '',
      notes: notesOf(e.checks).filter((note) => note !== W.early).slice(0, NOTES), error: lines.length ? '' : noAnswer(e),
    });
  });
  return Object.freeze({ mine: Object.freeze({ size: sizeOf(mine), lines: Object.freeze(mine) }), news: Object.freeze(news) });
}

/** What the colours mean, only for those that are on the page. */
export function keyOf(news) {
  const lines = news.flatMap((s) => s.lines);
  const has = (kind) => lines.some((l) => l.kind === kind);
  return Object.freeze({ same: has('same'), near: has('near'), allNew: lines.length > 0 && lines.every((l) => l.kind === 'new') });
}

/** The question before a new script takes the place of his. Always asked: it takes the OK and a waiting post with it. */
export function twoQuestion(state, n) {
  const C = T.confirm;
  return Object.freeze({ title: fmt(C.title, { n }), why: `${C.why}${state.approval.approved ? O.confirm.approved : ''}${state.approval.scheduled ? O.confirm.scheduled : ''}`, yes: C.yes, no: C.no });
}

/** After the pick: which one is in use, who wrote it (told only now), and what happens to the video. answer: what POST …/pick said, or null when its reply was lost. */
export function twoResult({ run, label, answer, asked }) {
  const at = run.entries.findIndex((e) => e.label === label);
  const who = answer?.view?.entries?.find((e) => e.label === label)?.providerLabel;
  const next = !answer ? '' : answer.waitingFor ? fmt(O.held, { what: answer.waitingFor }) : O.preview;
  return `${fmt(T.done, { n: at + 1 })}${who ? fmt(T.wrote, { who }) : ''}${next}${asked.approval.approved ? O.okBack : ''}${asked.approval.scheduled ? O.postStopped : ''}`;
}
