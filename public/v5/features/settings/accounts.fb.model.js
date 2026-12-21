// App v5 (UI3 Settings slice C1): the "Post to Facebook" switch, the pure side (GET /api/settings/facebook-switch, its preflight and eligibility
// reads, and POST /api/settings/facebook-switch). The state is read from the app's answer: "on" must be exactly true or false, anything else is
// "not known". The sentences about what will not go out are made here from numbers and rows, never from the app's own sentence.
// Pure: no DOM, no network, no timers.
import { accounts as S } from '../../strings/en.accounts.js';
import { fill, isObject, textOf } from './accounts.model.js';

const BASE = '/api/settings/facebook-switch';
export const FB_PATHS = Object.freeze({ status: BASE, preflight: `${BASE}/preflight`, eligibility: `${BASE}/eligibility` });
const SHOWN_ROWS = 5;
const KEPT_ROWS = 100;
const ELIGIBILITY_POSTS = 10;
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const isCount = (v) => Number.isInteger(v) && v >= 0;
const plural = (n, forms) => fill(forms[n === 1 ? 'one' : 'other'], { n });

const whenOf = (p) => textOf(p.slotText, 80) || textOf(p.scheduledAt, 80);
const rowOf = (p) => Object.freeze({ title: textOf(p.title, 120), when: whenOf(p) });
const listOf = (list) => Object.freeze({
  count: isObject(list) ? count(list.count) : 0,
  rows: Object.freeze(isObject(list) && Array.isArray(list.posts) ? list.posts.filter(isObject).slice(0, SHOWN_ROWS).map(rowOf) : []),
});

/** GET /api/settings/facebook-switch -> { on, unreadable, skipped: { count, rows }, ahead: { count, rows } } or null (not known). */
export function readFbSwitch(answer) {
  if (!isObject(answer) || typeof answer.on !== 'boolean') return null;
  return Object.freeze({ on: answer.on, unreadable: answer.unreadable === true, skipped: listOf(answer.skipped), ahead: listOf(answer.willNotGoOut) });
}

/** Turning on needs nothing more; turning off carries the confirmation the app asks for (the page asks first). A non-boolean sends nothing. */
export function fbRequest(on) {
  if (typeof on !== 'boolean') return null;
  return Object.freeze({ method: 'POST', path: BASE, body: Object.freeze(on ? { on: true } : { on: false, confirmed: true }) });
}

/** GET .../preflight -> what will not go out: { posts, versions, sending, rows }, or null when the numbers cannot be read. */
export function readPreflight(answer) {
  if (!isObject(answer) || ![answer.posts, answer.versions, answer.sending].every(isCount)) return null;
  const rows = Array.isArray(answer.rows) ? answer.rows.filter(isObject).slice(0, KEPT_ROWS).map((r) => Object.freeze({ kind: r.kind === 'version' ? 'version' : 'post', title: textOf(r.title, 120), when: textOf(r.slotText, 80) })) : [];
  return Object.freeze({ posts: answer.posts, versions: answer.versions, sending: answer.sending, rows: Object.freeze(rows) });
}

const rowLine = (r) => {
  if (r.kind === 'version') return fill(S.fb.version, { title: r.title });
  return r.title ? fill(S.fb.row, { title: r.title, when: r.when }) : fill(S.fb.rowNoTitle, { when: r.when });
};

/** The confirm's sentences: { summary: [..], rows: [..up to 5], more: 'and N more' | null }. */
export function preflightLines(pre) {
  const waiting = pre.posts + pre.versions > 0 ? [`${plural(pre.posts, S.fb.waitingPosts)} and ${plural(pre.versions, S.fb.waitingVersions)}`] : [S.fb.nothingWaiting];
  const summary = pre.sending > 0 ? [...waiting, plural(pre.sending, S.fb.sending)] : waiting;
  return Object.freeze({ summary: Object.freeze(summary), rows: Object.freeze(pre.rows.slice(0, SHOWN_ROWS).map(rowLine)), more: pre.rows.length > SHOWN_ROWS ? fill(S.fb.more, { n: pre.rows.length - SHOWN_ROWS }) : null });
}

/** GET .../eligibility -> { enough, eligible, median, zeroCount } or null. */
export function readEligibility(answer) {
  if (!isObject(answer) || typeof answer.enough !== 'boolean') return null;
  if (!answer.enough) return Object.freeze({ enough: false, eligible: null, median: null, zeroCount: 0 });
  if (typeof answer.eligible !== 'boolean' || !Number.isFinite(answer.median) || !isCount(answer.zeroCount)) return null;
  return Object.freeze({ enough: true, eligible: answer.eligible, median: answer.median, zeroCount: answer.zeroCount });
}

/** The answer to "is Facebook worth turning on", in plain words made from the numbers. */
export function eligibilityText(e) {
  if (!e.enough) return S.fb.notEnough;
  const head = `${fill(S.fb.median, { posts: ELIGIBILITY_POSTS, median: e.median })} ${e.eligible ? S.fb.eligible : S.fb.notEligible}`;
  return e.zeroCount ? `${head} ${fill(S.fb.zeroCount, { n: e.zeroCount })}` : head;
}
