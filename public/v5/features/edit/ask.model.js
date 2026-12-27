// "Ask for changes" on the Edit screen (pure): the server's answer (GET .../editor/proposal, read by public/js/editor-suggest-model.js) as one list in the
// order of his video. Each item says what it does in plain words, at which words, and what to play to hear that place.
import { suggestionModel } from '../../../js/editor-suggest-model.js';
import { fmt } from '../../strings/en.js';
import { ASK } from '../../strings/en.ask.js';
import { changesReader } from '../settings/ai.model.js';
import { fieldHref, keyHref } from '../settings/settings.model.js';
import { clockText, lineTime } from './clock.model.js';
import { screenWord } from './changes.model.js';
import { wordsIn } from './cap.cues.js';

const D = ASK.does;
const isNum = (n) => typeof n === 'number' && Number.isFinite(n);

/** The wishes to start from: only what the server can do for this video. A caption list made by hand is not shown on this screen, so its spelling is not offered. */
export const wishesFor = (pkg) => Object.keys(ASK.wishes).filter((key) => key !== 'spelling' || !pkg?.editSettings?.captions?.cues?.length);

/** Where the screen stands: none, asking, failed, ready, stale, accepted or skipped. An answer made for an older state of the edit is stale, whatever the server said when it was read; a wish he stopped himself is none. */
export function phaseOf(view, rev) {
  if (view?.status === 'cancelled') return 'none';
  const { phase } = suggestionModel(view);
  return phase === 'ready' && view.proposal.draftRev !== rev ? 'stale' : phase;
}

const wordsOf = (doc, k, mark) => doc.lines[k].words.map((i) => doc.words[i]).filter((w) => w.kept || mark(w)).map((w) => ({ text: w.text, mark: mark(w) }));
const at = (doc, k, play) => ({ k, words: wordsOf(doc, k, () => ''), play });
/** The words of a sentence that are in the video, first to last; null when none is: there is nothing to hear. */
const heard = (doc, k) => { const kept = (doc.lines[k]?.words ?? []).filter((i) => doc.words[i].kept); return kept.length ? { fromWord: kept[0], toWord: kept.at(-1) } : null; };

function cutItem({ takeId, ranges = [] }, { doc, roll }) {
  const cut = new Set(ranges.flatMap((r) => Array.from({ length: r.lastWord - r.firstWord + 1 }, (_, n) => screenWord(doc, roll, takeId, r.firstWord + n))).filter((i) => i >= 0));
  const all = [...cut].sort((a, b) => a - b);
  const lines = [...new Set(all.map((i) => doc.words[i].line).filter((k) => k >= 0))];
  if (!lines.length) return { what: D.cutWords };
  return { what: cut.size === 1 ? D.cutWord : D.cutWords, k: lines[0], words: lines.flatMap((k) => wordsOf(doc, k, (w) => (cut.has(w.i) ? 'del' : ''))), play: { fromWord: all[0], toWord: all.at(-1) } };
}

function sentenceItem({ lineId, decision }, { doc, pkg }) {
  const k = doc.lines.findIndex((l) => l.id === lineId);
  if (k < 0) return { what: decision === null ? D.back : D.without, words: [{ text: pkg?.takePlan?.lines?.find((l) => l.id === lineId)?.text ?? '', mark: '' }] };
  if (decision === null) return { what: D.back, k, words: doc.lines[k].words.map((i) => ({ text: doc.words[i].text, mark: 'ins' })), play: null };
  return { what: D.out, k, words: wordsOf(doc, k, () => 'del'), play: heard(doc, k) };
}

/** Two texts as one line: the words that differ stand beside each other, the old one marked out and the new one marked in. */
export function sideBySide(was, now) {
  const [a, b] = [wordsIn(was), wordsIn(now)];
  if (a.length !== b.length) return [{ text: a.join(' '), mark: 'del' }, { text: b.join(' '), mark: 'ins' }].filter((x) => x.text);
  return a.flatMap((text, i) => (text === b[i] ? [{ text, mark: '' }] : [{ text, mark: 'del' }, { text: b[i], mark: 'ins' }]));
}
function captionItem(command, { doc }, diff) {
  const words = sideBySide(diff?.before?.text ?? '', diff?.after?.text ?? command.text ?? '');
  const k = command.lineId ? doc.lines.findIndex((l) => l.id === command.lineId) : -1;
  return { what: D.caption, words, ...(k < 0 ? {} : { k, play: heard(doc, k) }) };
}

/** The first sentence in the video of a part of the script. */
const partLine = (doc, pkg, sceneId) => {
  const ids = new Set((pkg?.takePlan?.lines ?? []).filter((l) => l.sceneId === sceneId).map((l) => l.id));
  return doc.lines.findIndex((l) => l.kind === 'kept' && ids.has(l.id));
};
function partItem(what, sceneId, { doc, pkg }) {
  const k = partLine(doc, pkg, sceneId);
  return k < 0 ? { what } : { what, ...at(doc, k, heard(doc, k)) };
}

const than = (next, now, up, down, same) => (!isNum(next) || !isNum(now) || next === now ? same : next > now ? up : down);
function pausesItem({ face, broll }, { pkg }) {
  const plan = pkg?.takePlan ?? {};
  const moves = [[face, plan.pauseScales?.face], [broll, plan.pauseScales?.broll]].filter(([next]) => isNum(next)).map(([next, now]) => Math.sign(next - (now ?? plan.pauseScale ?? 1)));
  return { what: moves.every((m) => m < 0) ? D.pausesShorter : moves.every((m) => m > 0) ? D.pausesLonger : D.pauses };
}
const soundNow = ({ pkg, settings }, channel) => ({ ...settings?.production?.[channel], ...pkg?.editSettings?.[channel] });
function sfxItem({ enabled, volumeDb }, facts) {
  const now = soundNow(facts, 'sfx');
  if (enabled !== undefined && enabled !== (now.enabled !== false)) return { what: enabled ? D.sfxOn : D.sfxOff };
  return { what: than(volumeDb, now.volumeDb, D.sfxUp, D.sfxDown, D.other) };
}

const BY_TYPE = Object.freeze({
  'words.cut': cutItem,
  'line.decision': sentenceItem,
  'caption.line': captionItem,
  'caption.override': captionItem,
  'scene.layout': ({ sceneId, layout }, facts) => partItem(D[layout] ?? D.other, sceneId, facts),
  'point.move': ({ sceneId, toIndex }, facts) => partItem(toIndex < facts.pkg.scenes.findIndex((s) => s.id === sceneId) ? D.earlier : D.later, sceneId, facts),
  'pace.set': ({ speed }, { speed: now }) => ({ what: than(speed, now, D.faster, D.slower, D.other) }),
  'pauses.set': pausesItem,
  'music.set': ({ volumeDb }, facts) => ({ what: than(volumeDb, soundNow(facts, 'music').volumeDb, D.musicUp, D.musicDown, D.other) }),
  'sfx.set': sfxItem,
});

/**
 * The items in the order of the video, the ones about the whole video last: [{ index, what, words: [{ text, mark: 'del' | 'ins' | '' }], k (the sentence, or null),
 * play: { fromWord, toWord } | null, time ('0:12' or ''), why, check }]. facts: { doc, clock, roll, pkg, settings, speed }.
 */
export function askItems(view, facts) {
  const cards = new Map(suggestionModel(view).cards.map((c) => [c.index, c]));
  const items = (view?.proposal?.items ?? []).filter((it) => cards.has(it.index)).map((it) => {
    const { why, flags } = cards.get(it.index);
    const own = BY_TYPE[it.command?.type]?.(it.command, facts, it.diff?.[0]) ?? { what: D.other };
    const k = own.k ?? null;
    return { index: it.index, what: own.what, words: own.words ?? [], k, play: own.play ?? null, time: k === null ? '' : clockText(lineTime(facts.doc, facts.clock, facts.doc.lines[k])), why, check: flags.length > 0 };
  });
  const place = (it) => it.play?.fromWord ?? (it.k === null ? Infinity : facts.doc.lines[it.k].words[0]);
  return items.map((it) => ({ it, p: place(it) })).sort((a, b) => (a.p === b.p ? a.it.index - b.it.index : a.p - b.p)).map(({ it }) => it);
}

/** What is ticked before he does anything: all but what he has to hear first. */
export const firstTicks = (items) => items.filter((it) => !it.check).map((it) => it.index);

/** What did not fit, and whether not all words were read: { reasons: [text], cut }. */
export function leftOver(view) {
  const { skipped, notes } = suggestionModel(view);
  return { reasons: [...new Set(skipped.map((s) => s.reason))], cut: notes.length > 0 };
}

/** The AI's own sentence when it had nothing to change. */
export const replyOf = (view) => suggestionModel(view).reply;

// Why there is no answer, in this screen's words: the job keeps one plain sentence for each kind (src/content/edit-propose/propose.js).
const FAILS = [[/limit/i, ASK.limitAi], [/could not be reached/i, ASK.offline], [/billing|Gemini key/i, ASK.noKey], [/did not answer clearly/i, ASK.unclear]];
export function failedText(error) {
  const text = String(error ?? '');
  return FAILS.find(([sign]) => sign.test(text))?.[1] ?? (text.split(' — ')[0] || ASK.unclear);
}

const CODES = Object.freeze({ suggest_rate_limited: ASK.limit, suggest_no_ai: ASK.noKey, suggest_stale: ASK.staleNow, suggest_used: ASK.usedBefore, suggest_unreadable: ASK.staleNow });
/** A refused request in this screen's words; a request that got no answer says so. */
export const errorText = (err) => CODES[err?.code] ?? (Number.isInteger(err?.status) ? String(err.message ?? ASK.noAnswer) : ASK.noAnswer);

/** The numbers and reasons of the ticked items that do not fit any more: Map(index -> sentence). */
export const misfitsOf = (err) => new Map((err?.details?.items ?? []).filter((x) => Number.isInteger(x?.index)).map((x) => [x.index, fmt(ASK.misfit, { why: String(x.reason ?? '') }).trim()]));

// Where in Settings each reason is put right; '' where nothing there helps.
const CURE = Object.freeze({ noKey: keyHref('gemini_api_key'), billed: fieldHref('ai.gemini.freeTier'), main: '#/settings/ai', baked: '', unknown: '' });
/** Why he cannot ask here now: { text, href } or null. enabled: the switch; reader, canWrite: said by the server with the answer. */
export function hinder({ enabled, reader, canWrite = true }) {
  if (!enabled) return { text: ASK.off, href: fieldHref('aiEdit.proposals') };
  if (!canWrite) return { text: ASK.phoneNone, href: '' };
  return Object.hasOwn(CURE, reader) ? { text: ASK[reader], href: CURE[reader] } : null;
}

/**
 * What the panel says while the switch is off: { text, href, can }: what it does and where his words would go, by the rule of Settings, and that he can turn it on here;
 * or what stands in the way, with the way there. keys: the names of his saved keys, null: they could not be read, undefined: not looked at yet. The phone changes no setting.
 */
export function offerOf({ settings, keys, laptop }) {
  if (!laptop) return { text: ASK.phoneNone, href: '', can: false };
  if (keys === undefined) return { text: ASK.offer, href: '', can: false };
  const reader = changesReader({ ai: settings?.aiEdit?.ai, freeTier: settings?.ai?.gemini?.freeTier, keys });
  const goes = ASK.goes[reader] ?? ASK.reads[reader];
  return { text: `${ASK.offer} ${goes ?? ASK[reader]}`, href: goes ? '' : CURE[reader], can: Boolean(goes) };
}
