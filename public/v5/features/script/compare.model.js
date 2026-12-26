// UI3, Script screen: one "ask two AIs" run in plain words: who is asked, what it costs, why it cannot run, why an AI gave nothing. Pure.
// In: the app's own answers (GET /api/ai/compare/plan and /:runId). Used by "Other ways" (one line) and "Two new scripts".
import { fmt } from '../../strings/en.js';
import { AIS as A, WAYS as W } from '../../strings/en.script-tries.js';

const list = (v) => (Array.isArray(v) ? v : []);
const NEVER_ASKED = new Set(['off', 'not_for_task', 'private', 'over_limit']); // AIs that have no part in this: naming them would only confuse
const joined = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')}${A.and}${names.at(-1)}` : names.join(''));
const ready = (plan) => list(plan?.providers).filter((p) => p?.eligible).map((p) => p.name);

/** What he reads before he asks: { who: 'Gemini and OpenRouter', n, cost }. what: what is sent out ('your line and your request'). */
export function planWords(plan, what) {
  const names = ready(plan);
  return Object.freeze({ who: joined(names), n: names.length, cost: `${fmt(A.cost, { n: plan.calls })}${plan.notice ? fmt(A.third, { what }) : ''}` });
}

/** Why it cannot run now, as sentences: first what is missing, then each AI that could take part and why it does not. */
export function whyNot(plan) {
  const out = list(plan?.providers).filter((p) => !p.eligible && !NEVER_ASKED.has(p.whyCode));
  if (out.some((p) => p.whyCode === 'free_off')) return [A.why.free_off];
  const names = ready(plan);
  return [fmt(A.few, { have: names.length ? fmt(A.haveOne, { name: joined(names) }) : A.haveNone }), ...out.map((p) => fmt(A.why[p.whyCode] ?? A.why.other, { name: p.name }))];
}

/** The app's own checks of an answer ("phrase → better phrase", "line → what is wrong"), as remarks he can use; what says nothing to him is left out. */
export function notesOf(checks) {
  const noteOf = (check) => (/ends without a verb/.test(check) ? W.early : /^(?:claim |narration rhythm)/.test(check) ? '' : fmt(W.aiSound, { words: check.split(' → ')[0] }));
  return [...new Set(list(checks).map(noteOf).filter(Boolean))];
}

/** Why one AI gave nothing (the app's reason is technical: "busy (HTTP 503)", "JSON parse failed"). */
export function noAnswer(entry) {
  const reason = String(entry?.error ?? '');
  if (/quota/.test(reason)) return A.none.quota;
  if (/busy|rate limited/.test(reason)) return A.none.busy;
  return /in time|unreachable/.test(reason) ? A.none.late : A.none.other;
}
