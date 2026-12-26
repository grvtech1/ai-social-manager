// UI3, Script screen: "What was wrong?" after he changed something here himself, the rules. Pure. His answer is kept with the video (the feedback
// ledger, src/learning/ledger.js; no AI reads it). What the app could learn from it is a rule of its own closed list (src/learning/registry.js),
// shown to him in words and used only after his "Yes, remember".
import { fmt } from '../../strings/en.js';
import { TELL as T } from '../../strings/en.script-tries.js';

/** ui.tell with nothing asked. at: the line he changed (its id) or 'old' / 'two'; step 'ask' | 'sort' (his own words need a subject) | 'rules'; fid: the kept answer; off: he said "Not now". */
export const TELL_QUIET = Object.freeze({ at: null, step: 'ask', free: false, own: '', fid: null, kept: '', rules: Object.freeze([]), busy: false, error: '', off: false });

const labelOf = (tag) => T.tags.find((t) => t.tag === tag)?.label ?? '';

/** What the app keeps of his answer, as he reads it back. */
export const keptWords = (tag, own) => [labelOf(tag), own.trim()].filter(Boolean).join(': ');

/**
 * The rules his answer suggests, as he reads them: [{ key, text, note (a setting that changes at once), state }]. state: 'open' (he may say Yes) or
 * 'had' (the app already works by it). A rule he said no to before is not brought up again. known: GET /api/learning/rules, or null when it was not read.
 */
export function rulesOf(suggestions, known) {
  const status = new Map((known?.rules ?? []).map((r) => [r.key, r.status]));
  return Object.freeze((Array.isArray(suggestions) ? suggestions : []).filter((s) => typeof s?.key === 'string' && status.get(s.key) !== 'refuted').map((s) => Object.freeze({
    key: s.key,
    text: T.rules[s.key] ?? String(s.text ?? ''),
    note: ['setting', 'param'].includes(s.kind) ? fmt(T.sets, { what: T.settings[s.key] ?? T.settingOther }) : '',
    state: status.get(s.key) === 'confirmed' ? 'had' : 'open',
    message: '',
  })));
}

/** What the screen says after "Yes, remember" (rule = the server's answer): with a setting, its value before and now. */
export function rememberedText(rule) {
  const { before, after } = rule?.value ?? {};
  const said = (v) => (Number.isFinite(v) ? String(v) : '');
  return said(before) && said(after) ? fmt(T.changed, { what: T.settings[rule.key] ?? T.settingOther, before: said(before), after: said(after) }) : T.done;
}

/** Why a Yes changed nothing: the setting is at its end, or the app tried it on an edit he approved and that came out worse. */
export function notRemembered(message) {
  if (/^Already as far/.test(message)) return T.far;
  return /^Not confirmed/.test(message) ? T.worse : fmt(T.ruleFailed, { why: message });
}

/** The list with one rule changed (never in place). */
export const withRule = (rules, at, patch) => Object.freeze(rules.map((r, i) => (i === at ? Object.freeze({ ...r, ...patch }) : r)));
