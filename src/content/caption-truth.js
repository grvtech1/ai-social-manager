// One truth for his words: a caption he corrected (the same words, spelled right) is the script's own sentence once he saves.
// The plan, the point's narration, the opening hook, a title or a card made from the sentence all get the right word, and the
// caption entry, which has nothing left to say, goes. A text of his own, a hidden and a moved caption stay what they are
// (caption-lines.js). Only for a video that starts from his recording: a script says itself what is right. Pure.
import { sentences } from '../edit/lines.js';
import { tokensOf } from '../edit/tokens.js';
import { scriptWordsOf } from '../edit/captions.js';
import { bare } from '../edit/common-words.js';
import { headOf, knownWord, phrase, tailOf } from '../edit/heard-finish.js';
import { doubtsIn } from '../edit/heard-check.js';
import { correctionsIn, spelledAs, swappedIn, wordsOf } from '../edit/respelled.js';
import { truncate } from '../core/util.js';
import { isRecordingOrigin, typedFor } from './recording-origin.js';
import { openingWords } from './opening-words.js';
import { teaches } from './word-fixes.js';
import { captionLineEdits, captionLinesFor, editFor, planMarker, saidIn, withLines } from './caption-lines.js';

const MAX_LINE = 400; // package-schema.js captionLineSchema
const HEADLINE = 120; // recording-package.js sceneOf
const END_MARK = /[.!?…।॥]+["'”’)\]]*$/u;

/** The words of his take in this sentence that read `text`: { raw (as heard, before the app changed them; null for a part of one change), changed }, or null. */
function heardAs(words, text) {
  const size = wordsOf(text).length;
  for (let i = 0; i + size <= words.length; i += 1) {
    const part = words.slice(i, i + size);
    if (phrase(part.map((w) => w.text).join(' ')) !== phrase(text)) continue;
    const cut = [[words[i - 1], part[0]], [part.at(-1), words[i + size]]].some(([a, b]) => a?.was && a.was === b?.was && a.was.includes(' '));
    const raw = cut ? null : part.map((w) => w.was ?? w.text).filter((t, k, all) => !(part[k].was && k && all[k - 1] === t)).join(' ');
    return { raw, changed: part.some((w) => w.was) };
  }
  return null;
}

/** What he corrected in a sentence: `said` (its caption without his change) against `text`: the runs of correctionsIn(), or null for a text of his own. */
export function correctionOf(said, text, { typed = [], words = [] } = {}) {
  const heard = wordsOf(said);
  const known = knownWord(typed);
  const doubts = doubtsIn(heard.map((t) => ({ text: t })), { typed });
  const isBack = (run) => { const was = heardAs(words, heard.slice(run.from, run.to).join(' ')); return Boolean(was?.changed && was.raw) && phrase(was.raw) === phrase(wordsOf(text).slice(run.at, run.end).join(' ')); };
  return correctionsIn(heard, wordsOf(text), {
    isName: (t) => /^\P{L}*\p{Lu}/u.test(t) && known(t),
    sure: (run) => doubts.some((d) => run.from <= d.lastWord && d.firstWord < run.to) || isBack(run),
  });
}

/** The sentence with his corrections; the words he cut out of it stay in the script where they were. Null when they cannot be put in without doubt. */
function correctedLine(line, unsaid, said, text, runs) {
  const all = scriptWordsOf(line.text);
  const gone = new Set(unsaid.map((u) => u.at));
  if (!gone.size) {
    const mark = line.text.match(END_MARK)?.[0];
    return mark && !END_MARK.test(text) ? `${text}${mark}` : text;
  }
  const places = all.flatMap((_, i) => (gone.has(i) ? [] : [i]));
  const shown = wordsOf(said);
  if (places.length !== shown.length) return null;
  const only = shown.flatMap((w, i) => { const run = runs.find((r) => i >= r.from && i < r.to); return run ? (i === run.from ? wordsOf(run.right) : []) : [w]; }).join(' ');
  if (only !== text) return null; // he changed marks too: they would be lost beside a cut
  const put = new Map(runs.flatMap(({ from, to, right }) => {
    const [first, last] = [places[from], places[to - 1]];
    const words = right.replace(headOf(right), '');
    const plain = tailOf(words) ? words.slice(0, -tailOf(words).length) : words;
    return [[first, `${headOf(all[first])}${plain}${tailOf(all[last])}`], ...places.slice(from + 1, to).map((i) => [i, ''])];
  }));
  return all.map((w, i) => put.get(i) ?? w).filter(Boolean).join(' ');
}

const bareList = (text) => wordsOf(text).map(bare);
/** A text made from the sentence (all of it or some of its words in a row), with the right words; any other text as it is. */
function madeFrom(text, said, runs) {
  const [own, line] = [bareList(text), bareList(said)];
  const at = own.length ? line.findIndex((_, i) => own.every((w, k) => line[i + k] === w)) : -1;
  if (at < 0) return text;
  const inside = runs.filter((r) => r.from < at + own.length && r.to > at);
  if (!inside.length || inside.some((r) => r.from < at || r.to > at + own.length)) return text;
  const loud = text === text.toUpperCase() && text !== text.toLowerCase();
  const words = wordsOf(text);
  const out = words.flatMap((w, k) => {
    const run = inside.find((r) => k + at >= r.from && k + at < r.to);
    if (!run) return [w];
    return k + at === run.from ? [`${headOf(w)}${phraseOf(run.right)}${tailOf(words[run.to - 1 - at])}`] : [];
  }).join(' ');
  return loud ? out.toUpperCase() : out;
}
const phraseOf = (right) => { const text = right.slice(headOf(right).length); return tailOf(text) ? text.slice(0, -tailOf(text).length) : text; };

const plainWords = (right) => wordsOf(right).map(phraseOf).join(' ');

const inLine = (line, x) => x.takeId === line.takeId && x.from >= line.start - 0.001 && x.to <= line.end + 0.001;
const params = (value, make) => (typeof value === 'string' ? make(value) : Array.isArray(value) ? value.map((v) => params(v, make)) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, params(v, make)])) : value);

/** The package with one sentence written another way everywhere it stands, or null when the script could not hold it. */
function rewritten(pkg, line, next, card) {
  const scene = pkg.scenes.find((s) => s.id === line.sceneId);
  const k = Number(line.id.split(':').pop()) - 1;
  const own = sentences(scene?.narration);
  if (own[k] !== line.text || next.length > MAX_LINE) return null;
  const narration = own.map((s, i) => (i === k ? next : s)).join(' ');
  const read = sentences(narration);
  if (read.length !== own.length || read[k] !== next) return null; // a mark he typed would make two sentences of it
  const settings = pkg.editSettings;
  return {
    ...pkg,
    hooks: pkg.hooks.map((h) => (h.text === openingWords(line.text) ? { ...h, text: openingWords(next) } : h)),
    scenes: pkg.scenes.map((s) => ({
      ...s, ...(s === scene ? { narration } : {}),
      ...(s.visual?.type === 'title' && s.visual.headline === truncate(line.text, HEADLINE) ? { visual: { ...s.visual, headline: truncate(next, HEADLINE) } } : {}),
    })),
    takePlan: { ...pkg.takePlan, lines: pkg.takePlan.lines.map((l) => (l.id === line.id ? { ...l, text: next } : l)) },
    ...(settings ? { editSettings: {
      ...settings,
      ...(settings.inserts ? { inserts: settings.inserts.map((x) => (x.text && inLine(line, x) ? { ...x, text: card(x.text) } : x)) } : {}),
      ...(settings.effects ? { effects: settings.effects.map((x) => (inLine(line, x.anchor) ? { ...x, params: params(x.params, card) } : x)) } : {}),
    } } : {}),
  };
}

/** What the corrections of one sentence teach: words the recogniser wrote -> what he wrote; words of the app he put back; his own correction corrected. */
function taught(runs, words) {
  return runs.reduce((out, run) => {
    const was = heardAs(words, run.heard);
    const right = plainWords(run.right);
    if (!was) return run.alike ? { ...out, again: [...out.again, { from: run.heard, right }] } : out; // another name is no other spelling
    if (!was.raw) return out;
    if (was.changed && phrase(was.raw) === phrase(right)) return { ...out, back: [...out.back, was.raw] };
    return run.alike ? { ...out, pairs: [...out.pairs, { heard: was.raw, right }] } : out;
  }, { pairs: [], back: [], again: [] });
}

/** One sentence whose caption is a correction, put into the script; the same state when it is none. */
function foldLine(state, row, { typed, wordsByTake }) {
  const pkg = state.package;
  const { lines } = pkg.takePlan;
  const line = lines.find((l) => l.id === row.id);
  const edits = captionLineEdits(pkg);
  const edit = editFor(edits, line, lines);
  const words = wordsIn(pkg.takePlan, line.id, wordsByTake);
  const runs = edit?.text && !row.check ? correctionOf(row.said, row.text, { typed, words }) : null;
  const unsaid = planMarker(pkg.takePlan, wordsByTake)(line.text, line.id);
  // Only a mark or a capital is another caption, not another script; a torn number joined ("1 , 200") is the script's too.
  const spelled = runs?.length || (runs && wordsOf(row.said).length !== wordsOf(row.text).length);
  const next = spelled && correctedLine(line, unsaid, row.said, row.text, runs);
  if (!next || !tokensOf(next).length) return state;
  const written = rewritten(pkg, line, next, (text) => madeFrom(text, row.said, runs));
  if (!written) return state;
  const others = edits.filter((e) => e !== edit);
  const rest = { ...(edit.hide ? { hide: true } : {}), ...(edit.shift ? { shift: edit.shift } : {}) };
  const stays = Object.keys(rest).length ? [{ lineId: line.id, was: next, ...rest }] : [];
  const learned = taught(runs, words);
  return { package: withLines(written, [...others, ...stays]), pairs: [...state.pairs, ...learned.pairs], back: [...state.back, ...learned.back], again: [...state.again, ...learned.again] };
}

/** Where else the words he just corrected stand: the captions of the other sentences as they would be, [{ lineId, text, places }]. A text of his own and a hidden one are left alone. */
function elsewhere(lines, id, runs) {
  const known = runs.filter((run) => teaches({ heard: run.heard, right: plainWords(run.right) }));
  return lines.filter((row) => row.id !== id && !row.hide && !row.check && (row.mark === undefined || row.fix)).flatMap((row) => {
    const next = known.reduce((now, run) => { const swapped = swappedIn(now.text, run.heard, plainWords(run.right)); return { text: swapped.text, places: now.places + swapped.places }; }, { text: row.text, places: 0 });
    return next.places ? [{ lineId: row.id, ...next }] : [];
  });
}

/** How the shown words of a sentence differ from the heard ones by their spelling: { spelled?, joined? }. Nothing for a text of his own. */
function spelling(row, words, typed) {
  if (row.hide || (row.mark !== undefined && !row.fix)) return {};
  const heard = words.map((w) => w.text);
  if (!correctionOf(heard.join(' '), row.text, { typed, words }) || heard.length !== wordsOf(heard.join(' ')).length) return {};
  const { words: spelled, joined } = spelledAs(heard, wordsOf(row.text));
  return { ...(spelled.length ? { spelled } : {}), ...(joined.length ? { joined: joined.join(', ') } : {}) };
}

/**
 * The answer of captionLinesFor() with what the words are to him:
 * fix: the caption he changed is a correction, [{ heard, right }] (its words are his words, not a text of their own);
 * more: the other sentences with the same words, as they would be: [{ lineId, text, places }];
 * spelled: [[number of the word he says, heard, shown]], joined: the text of words that were joined or split.
 */
export function markFixes(pkg, shown, wordsByTake = {}) {
  if (!shown || !isRecordingOrigin(pkg)) return shown;
  const typed = typedFor(pkg);
  const words = (row) => wordsIn(pkg.takePlan, row.id, wordsByTake);
  const runsOfRow = new Map();
  const lines = shown.lines.map((row) => {
    const runs = row.mark !== undefined && !row.check ? correctionOf(row.said, row.text, { typed, words: words(row) }) : null;
    if (!runs) return row;
    runsOfRow.set(row.id, runs);
    return { ...row, fix: runs.map(({ heard, right }) => ({ heard, right })) };
  });
  return { ...shown, lines: lines.map((row) => {
    const more = runsOfRow.has(row.id) ? elsewhere(lines, row.id, runsOfRow.get(row.id)) : [];
    return { ...row, ...(more.length ? { more } : {}), ...spelling(row, words(row), typed) };
  }) };
}
/** Did this caption stand just so, on a sentence that was in the video, before this save? Then he corrected nothing now: an older recording keeps its words. */
function stoodSo(pkg, before, id) {
  const now = pkg.takePlan.lines.find((l) => l.id === id);
  // the same second of the same take is the same sentence, also when another opening gave it a new name
  const then = before?.takePlan?.lines?.find((l) => l.status === 'kept' && l.takeId === now.takeId && l.start === now.start) ?? before?.takePlan?.lines?.find((l) => l.id === id);
  const said = (p, line) => {
    const edit = line && editFor(captionLineEdits(p), line, p.takePlan.lines);
    return edit?.text && !edit.hide && line.status === 'kept' ? edit.text : null;
  };
  return said(before, then) !== null && said(before, then) === said(pkg, now);
}

const wordsIn = (plan, id, wordsByTake) => { const line = plan.lines.find((l) => l.id === id); return saidIn(plan, line, wordsByTake[line.takeId]); };

/**
 * { package, pairs: [{ heard, right }], back: [heard], again: [{ from, right }] }: the package with every corrected caption in its script, and
 * what to remember of it (word-fixes.js). The same package when there is none. wordsByTake: the takes' saved words; before: the package as it was saved last.
 */
export function withCorrections(pkg, wordsByTake = {}, before = null) {
  const none = { package: pkg, pairs: [], back: [], again: [] };
  if (!isRecordingOrigin(pkg) || !captionLineEdits(pkg).some((e) => e.text)) return none;
  const rows = captionLinesFor(pkg, wordsByTake)?.lines.filter((r) => r.mark !== undefined && !stoodSo(pkg, before, r.id)) ?? [];
  return rows.reduce((state, row) => foldLine(state, row, { typed: typedFor(pkg), wordsByTake }), none);
}
