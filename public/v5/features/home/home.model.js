// App v5 P1A: the Home model (pure, immutable): the preflight band rows, the 6 looks, the topic check and short labels.
import { STRINGS, fmt } from '../../strings/en.js';

const LEVEL_ORDER = Object.freeze({ block: 0, warn: 1 });
const TOPIC_MIN = 5; // the same limits as POST /api/topics (src/web/api-content.js)
const TOPIC_MAX = 120;

/**
 * How far the six setup steps are, as the older look counts them: the brand (a name and a handle), the three accounts, the voice and
 * the phone. `open`: the ones that are not done, in that order. null when one of the three readings is missing (`phone`: is one added,
 * or null): nothing is counted by guess.
 */
export function setupDone({ settings, accounts, phone }) {
  if (!settings || !accounts || typeof phone !== 'boolean') return null;
  const handles = settings.brand?.handles ?? {};
  const steps = [
    ['brand', settings.brand?.name && (handles.instagram || handles.youtube)],
    ...['youtube', 'instagram', 'facebook'].map((p) => [p, accounts[p]?.status === 'connected']),
    ['voice', settings.production?.voice?.provider],
    ['phone', phone],
  ];
  const open = steps.filter(([, done]) => !done).map(([id]) => id);
  return Object.freeze({ done: steps.length - open.length, total: steps.length, open });
}

/**
 * GET /api/preflight data ({ checks: [{ id, level, message, fix }] }) -> the band's rows: block first, then warn.
 * Anything missing or malformed gives no rows, so the band stays hidden.
 */
export function preflightRows(answer) {
  const checks = Array.isArray(answer?.checks) ? answer.checks : [];
  const rows = checks
    .filter((c) => c && typeof c === 'object' && c.level in LEVEL_ORDER)
    .map((c, i) => ({ i, row: Object.freeze({ id: String(c.id ?? ''), level: c.level, message: String(c.message ?? ''), fix: String(c.fix ?? '') }) }))
    .sort((a, b) => LEVEL_ORDER[a.row.level] - LEVEL_ORDER[b.row.level] || a.i - b.i)
    .map((x) => x.row);
  return Object.freeze(rows);
}

const look = (key, tag, still, mixable = true) => Object.freeze({ key, tag, still, mixable, label: STRINGS.looks[key].label, use: STRINGS.looks[key].use });

/** The 6 looks (DESIGN.md 0b), each with its sticker colour and a bundled frame from his reels (the text card is drawn by the page). */
export const LOOKS = Object.freeze([
  look('face', 't-face', 'face.jpg'),
  look('3d', 't-3d', 'd3a.jpg'),
  look('screen', 't-scr', 'scr.jpg'),
  // The owner's call (8-9 Dec): Paper drawing stays a look he can pick by hand, but "Mix looks for me" never uses it.
  look('riso', 't-riso', 'riso.jpg', false),
  look('clip', 't-clip', 'clip.jpg'),
  look('text', 't-text', null),
]);

/** The looks "Mix looks for me" may use. */
export const MIX_LOOKS = Object.freeze(LOOKS.filter((l) => l.mixable));

/** The prompt's topic, checked like the server does. */
export function checkTopic(text) {
  const title = String(text ?? '').trim();
  const ok = title.length >= TOPIC_MIN && title.length <= TOPIC_MAX;
  return { ok, title, error: ok ? '' : STRINGS.home.tooShort };
}

/** 'Setup: 1 to do' / 'Setup: 3 to do'; '' for none. */
export const needsText = (n) => (n > 0 ? fmt(n === 1 ? STRINGS.top.needsOne : STRINGS.top.needsMany, { n }) : '');

/** A hook score has no number yet: '4 of 5 checks'. '' when unknown. */
export const checksText = (passed, total) => (Number.isInteger(passed) && Number.isInteger(total) ? fmt(total === 1 ? STRINGS.checks.one : STRINGS.checks.many, { n: passed, total }) : '');

/** Does this keydown in the topic box mean "send it"? Enter alone, and not while an IME (Hindi typing) is still composing a word. */
export const isSubmitKey = (ev) => ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing;
