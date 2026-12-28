// "Suggest places": at most three places for an effect, each with a reason that names what the app saw. No AI call and no
// network: it reads the words, the pages and the plan the screen already has, and asks the planner about every offer.
// Pure: the engine (planFootage, effects, numbersIn) is handed in.
//   suggestPlaces(engine, input, effects, { dismissed }) -> [{ key, kind, effect, params, target, words, reason, at }]
// input: what previewPlan takes, plus popups [{ sceneId, word }] (the words the video pops up by itself).
import { FX, fill } from '../../strings/en.effects.js';
import { limitReason, MOST as MOST_EFFECTS, shownText, stampWord, targetOf, wordsText } from './fx.model.js';
import { candidateOf } from './fx.library.model.js';
import { previewPlan } from './fx.plan.model.js';
import { findWords, passageWords } from './fx.page.model.js';

export const MOST = 3;
/** Provisional. Higher first; see the two takings-away in `scoreOf`. */
export const SCORES = Object.freeze({ number: 5, turn: 4, page: 4, part: 3, still: 2 });
const NEAR = 10; // s: two effects closer than this take away from each other
const FIRST = 3; // s: nothing before this
const LAST = 1.5; // s: nothing this close to the end
const PAUSE = 0.25; // s of silence before a turning word inside a sentence
const STILL = 6; // s of his face with nothing new
const PUSH_FOR = 4; // s of words a slow push lies on
const CARDS = new Set(['prompt', 'code', 'compare', 'media']); // src/media/render.js CARD_VISUALS
const TURNS = [['sach', 'yeh', 'hai'], ['sach', 'ye', 'hai'], ['asli', 'baat'], ['lekin'], ['magar'], ['but'], ['problem']]; // hinglish-ok: the words he turns with
const COUNTED = /^(?:step|number|no|point|tip|part|rule|reason|galti|tarika|chapter|day|version|v)$/; // hinglish-ok: what he counts his points with
const UNIT = /^(?:%|percent|pratishat|rupees?|rupaye|rupay|dollars?|km|kg|gb|mb|minutes?|seconds?|hours?|ghante|din|days?|saal|years?|mahine|months?|baar|times|log|people)$/; // hinglish-ok: units he says

const bare = (text) => String(text ?? '').toLowerCase().replace(/(\d),(?=\d)/g, '$1').replace(/[^a-z0-9.]/g, '').replace(/\.+$/, '');
const sameWord = (word, anchor) => word === anchor || (anchor.length >= 4 && word.startsWith(anchor.slice(0, 4)));
const SMALL = /^(?:the|a|an|of|in|on|to|and|or|is|for|with|hai|ka|ki|ke|se)$/; // hinglish-ok: words a phrase should not end on

/** The sentences he kept, as word numbers. */
const sentencesOf = (doc, kept) => doc.lines.filter((l) => l.kind === 'kept' && !l.missed).map((l) => l.words.filter((i) => kept.has(i))).filter((ids) => ids.length);

/** Words that carry something already: an effect, a card of his, or a word the video pops up. */
function takenWords(input, effects, scenes) {
  const { doc, popups = [] } = input;
  const out = new Set(doc.words.filter((w) => w.insert).map((w) => w.i));
  for (const e of effects) for (let i = e.anchor.firstWord; i <= e.anchor.lastWord; i += 1) out.add(i);
  for (const { sceneId, word } of popups) {
    const anchor = bare(String(word).split(/\s+/)[0]);
    if (anchor) for (const [i, scene] of scenes) if (scene === sceneId && sameWord(bare(shownText(doc.words[i])), anchor)) out.add(i);
  }
  return out;
}

/** A year, a version or a place in a list is said as a number but is not one that must land. */
function mustLand(found, tokens, said) {
  const before = tokens[found.i0 - 1]?.t ?? '';
  const after = tokens[found.i1 + 1]?.t ?? '';
  const unit = UNIT.test(after) || said.slice(found.i0, found.i1 + 1).some((t) => /[%₹$]/.test(t));
  if (COUNTED.test(before)) return false;
  if (unit) return true;
  if (!Number.isInteger(found.value)) return false; // "4.5" with no unit is a version
  return !(found.i0 === found.i1 && /^(?:19|20)\d\d$/.test(tokens[found.i0].t)); // a year
}

function numberCandidates(engine, { doc }, sentences) {
  return sentences.flatMap((ids) => {
    const said = ids.map((i) => shownText(doc.words[i])); // as he corrected them
    const tokens = ids.map((i, n) => ({ t: bare(said[n]), s: doc.words[i].start, e: doc.words[i].end }));
    return engine.numbersIn(tokens).filter((found) => mustLand(found, tokens, said)).map((found) => {
      const unit = /^(?:percent|pratishat|rupees?|rupaye)$/.test(tokens[found.i1 + 1]?.t ?? '') ? 1 : 0; // hinglish-ok: units he says
      const run = ids.slice(found.i0, found.i1 + 1 + unit);
      // as he says it, never rounded or converted; only the stops and commas around it go
      const spoken = run.map((i) => shownText(doc.words[i]).replace(/^[^\p{L}\p{N}₹$]+|[^\p{L}\p{N}%+]+$/gu, '')).join(' ');
      const word = spoken.toUpperCase();
      const stamp = word && word.length <= 14 ? [{ effect: 'stamp', params: { word }, reason: fill(FX.suggestStamp, { words: spoken }) }] : [];
      return { kind: 'number', first: run[0], last: run.at(-1), tries: [...stamp, { effect: 'zoom', params: { size: 'small' }, reason: fill(FX.suggestZoom, { words: spoken }) }] };
    });
  });
}

/** The longest run of a sentence that stands on the page of its point, in the same order, or null. */
function pageRun(doc, ids, words) {
  let best = null;
  for (let a = 0; a < ids.length; a += 1) {
    for (let b = ids.length - 1; b >= a + (best ? best.b - best.a : 0); b -= 1) {
      const run = ids.slice(a, b + 1);
      const hit = findWords(words, run.map((i) => doc.words[i].text).join(' '));
      const enough = run.some((i) => bare(doc.words[i].text).length >= (run.length === 1 ? 6 : 4));
      if (hit && enough) { if (!best || b - a > best.b - best.a) best = { a, b, hit, first: run[0] }; break; }
    }
  }
  if (!best) return null;
  let { b } = best;
  while (b > best.a && SMALL.test(bare(doc.words[ids[b]].text))) b -= 1; // "through the" reads as "through"
  return { ...best, last: ids[b] };
}

function pageCandidates({ doc, pkg, pageData = {} }, sentences, scenes) {
  return sentences.flatMap((ids) => {
    const broll = (pkg.scenes ?? []).find((s) => s.id === scenes.get(ids[0]))?.broll;
    const page = broll?.kind === 'page' ? pageData[broll.assetId] : null;
    const run = page?.words?.length ? pageRun(doc, ids, page.words) : null;
    if (!run) return [];
    // the video draws neither without his marked words
    const mark = broll.page?.marks?.[0];
    const marked = mark?.text ? findWords(page.words, mark.text, mark.near) : null;
    if (!marked) return [];
    // the line is drawn under the marked words, the close-up shows a passage round them: offer only what shows the words he says
    const underLine = run.hit.start < marked.end && marked.start < run.hit.end;
    const shown = new Set(passageWords(page.words, page.words[marked.start][5], [marked]));
    const inPassage = page.words.slice(run.hit.start, run.hit.end).every((w) => shown.has(w));
    const tries = [
      ...(underLine ? [{ effect: 'marker', params: null, reason: FX.suggestMarker }] : []),
      ...(inPassage ? [{ effect: 'page', params: null, reason: FX.suggestPage }] : []),
    ];
    return tries.length ? [{ kind: 'page', first: run.first, last: run.last, tries }] : [];
  });
}

/** The first turn of each sentence that is a turn: at its start, or after a short silence. */
function turnCandidates({ doc }, sentences) {
  return sentences.flatMap((ids) => {
    const said = ids.map((i) => bare(doc.words[i].text));
    for (let k = 0; k < ids.length; k += 1) {
      const turn = TURNS.find((words) => words.every((w, n) => said[k + n] === w));
      if (!turn) continue;
      const after = k ? doc.words[ids[k]].start - doc.words[ids[k - 1]].end : 0;
      if (k > 1 && after < PAUSE) continue;
      const word = turn.length > 1 ? turn.join(' ') : said[k];
      return [{ kind: 'turn', first: ids[k], last: ids[k + turn.length - 1], tries: [{ effect: 'snap', params: null, reason: fill(FX.suggestTurn, { word }) }] }];
    }
    return [];
  });
}

/** A point that starts on a change of picture. */
function partCandidates(plan, sentences, scenes) {
  const seen = new Set([scenes.get(sentences[0]?.[0])]);
  const at = new Map(plan.words.map((w) => [w.index, w]));
  return sentences.flatMap((ids) => {
    const scene = scenes.get(ids[0]);
    if (seen.has(scene)) return [];
    seen.add(scene);
    const frame = at.get(ids[0]).start * 30;
    const cut = plan.clip.cuts.some((c) => Math.abs(c - frame) <= 9);
    return cut ? [{ kind: 'part', first: ids[0], last: ids[0], tries: [{ effect: 'whip', params: null, reason: FX.suggestWhip }] }] : [];
  });
}

/** Stretches of his face with nothing new for more than STILL seconds: the words a slow push can lie on. */
function stillCandidates(plan, input, sentences) {
  const at = new Map(plan.words.map((w) => [w.index, w]));
  const total = plan.clip.frames / 30;
  const full = [...plan.clip.pages, ...plan.clip.splits].map((r) => [r.startFrame / 30, (r.startFrame + r.frames) / 30]);
  const marks = [
    ...plan.clip.cuts.map((c) => c / 30),
    ...plan.clip.zooms.flatMap((z) => [z.startFrame / 30, (z.startFrame + z.frames) / 30]),
    ...plan.parts.flatMap((p) => [p.startFrame / 30, (p.startFrame + p.frames) / 30]),
    ...full.flat(),
    ...plan.words.filter((w) => input.doc.words[w.index].insert).map((w) => w.start),
  ];
  const events = [...new Set([0, ...marks, total])].sort((a, b) => a - b);
  return events.slice(1).flatMap((to, k) => {
    const from = events[k];
    if (to - from <= STILL || full.some(([a, b]) => from >= a - 0.1 && to <= b + 0.1)) return [];
    const tries = [{ effect: 'push', params: null, reason: fill(FX.suggestPush, { n: Math.round(to - from) }) }];
    // every sentence inside the stretch: the planner may refuse the first ones (the opening title is still on)
    return sentences.flatMap((ids) => {
      const inside = ids.filter((i) => at.get(i).start >= Math.max(FIRST, from + 1) && at.get(i).end <= to - 1);
      if (inside.length < 3) return [];
      const run = inside.filter((i) => at.get(i).end <= at.get(inside[0]).start + PUSH_FOR);
      return [{ kind: 'still', first: run[0], last: run.at(-1), tries }];
    });
  });
}

const keyOf = (doc, effect, { takeId, firstWord, lastWord }) => `${takeId}:${effect}:${firstWord}-${lastWord}:${wordsText(doc, firstWord, lastWord).toLowerCase()}`.slice(0, 200);
const noteKey = (n) => `${n.id}|${n.message}`;

export function suggestPlaces(engine, input, effects, { dismissed = new Set() } = {}) {
  const { doc, pkg } = input;
  if (!doc.words.length) return [];
  const base = previewPlan(engine, input, effects);
  const known = new Set(base.notes.map(noteKey));
  const at = new Map(base.words.map((w) => [w.index, w]));
  const scenes = new Map(base.words.map((w) => [w.index, w.sceneId]));
  const sentences = sentencesOf(doc, at);
  const end = base.clip.frames / 30;
  const taken = takenWords(input, effects, scenes);
  const carded = new Set((pkg.scenes ?? []).filter((s) => CARDS.has(s.visual?.type) && !s.broll?.assetId).map((s) => s.id));
  const startOf = (c) => at.get(c.first).start;
  const free = (c) => at.has(c.first) && at.has(c.last) && startOf(c) >= FIRST && at.get(c.last).end <= end - LAST
    && !Array.from({ length: c.last - c.first + 1 }, (_, k) => c.first + k).some((i) => taken.has(i))
    && !(c.kind === 'number' && carded.has(scenes.get(c.first)));
  const others = effects.map((e) => at.get(e.anchor.firstWord)?.start).filter((t) => t !== undefined);
  const scoreOf = (c, chosen) => {
    const near = [...others, ...chosen.map((s) => s.at)].some((t) => Math.abs(t - startOf(c)) < NEAR);
    const often = effects.filter((e) => e.effect === c.tries[0].effect).length >= 2;
    return SCORES[c.kind] - (near ? 1 : 0) - (often ? 1 : 0);
  };

  const stored = (s, n) => ({ ...candidateOf(engine, doc, s.effect, s.target, s.params), id: `fxs${n}` });
  const quiet = (list, ids) => {
    const plan = previewPlan(engine, input, list);
    const drawn = new Set(plan.parts.flatMap((p) => p.id.split('+')));
    return ids.every((id) => drawn.has(id)) && plan.notes.every((n) => known.has(noteKey(n)));
  };
  /** The first of the candidate's effects that draws, alone and with those already chosen, and adds no warning. */
  const offer = (c, chosen) => {
    const target = targetOf(doc, pkg, { from: c.first, to: c.last });
    if (target.error || effects.length + chosen.length >= MOST_EFFECTS) return null;
    if (chosen.some((s) => c.first <= s.target.lastWord && c.last >= s.target.firstWord)) return null; // one thing at a moment
    for (const { effect, params, reason } of c.tries) {
      const key = keyOf(doc, effect, target);
      if (dismissed.has(key) || chosen.some((s) => s.effect === effect) || limitReason(doc, pkg, effect, target)) continue;
      const word = effect === 'stamp' ? params?.word ?? stampWord(doc, target) : null;
      const one = { key, kind: c.kind, effect, params: word ? { ...params, word } : params, target, words: wordsText(doc, c.first, c.last).replace(/[.,!?;:]+$/, ''), reason, at: startOf(c) };
      const all = [...chosen, one];
      const list = all.map(stored);
      if (quiet([...effects, list.at(-1)], [list.at(-1).id]) && quiet([...effects, ...list], list.map((e) => e.id))) return one;
    }
    return null;
  };

  let left = [
    ...numberCandidates(engine, input, sentences), ...turnCandidates(input, sentences), ...pageCandidates(input, sentences, scenes),
    ...partCandidates(base, sentences, scenes), ...stillCandidates(base, input, sentences),
  ].filter(free);
  let chosen = [];
  while (chosen.length < MOST && left.length) {
    const next = left.map((c) => ({ c, score: scoreOf(c, chosen) })).sort((a, b) => b.score - a.score || startOf(a.c) - startOf(b.c))[0].c;
    left = left.filter((c) => c !== next && !(next.kind === 'turn' && c.kind === 'turn' && chosen.some((s) => s.kind === 'turn')));
    if (next.kind === 'turn' && chosen.some((s) => s.kind === 'turn')) continue;
    const one = offer(next, chosen);
    if (one) chosen = [...chosen, one];
  }
  return Object.freeze([...chosen].sort((a, b) => a.at - b.at));
}
