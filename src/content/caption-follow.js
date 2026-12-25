// Pure: what the editor commands do with hand-made captions (editSettings.captions.cues) so that a caption stays on its words.
// Output times are never computed here (a command has no joined clip): the commands keep the ANCHORS true, and
// src/edit/caption-anchors.js puts them on the timeline where the clip is known (render, GET editor/captions).
// Every function returns new objects; nothing is changed in place except where the name says `pkg` is edited (as the
// other editor commands edit their draft copy).
import { anchorCue, placeWords } from '../edit/caption-anchors.js';
import { tokensOf } from '../edit/tokens.js';
import { invalid } from '../core/errors.js';

const SAME_TIME = 0.001;

export const cuesOf = (pkg) => pkg.editSettings?.captions?.cues ?? [];
/** True when a hand-made caption has no anchor: its absolute times would stop matching after a change (today's refusal). */
export const hasUnanchoredCues = (pkg) => cuesOf(pkg).some((c) => !c.anchor);
/**
 * True when a change of structure would leave a hand-made caption on the wrong time: a cue with no anchor, or a per-caption time
 * edit (caption.override: absolute times of cue number N, not tied to words) over hand-made captions. Today's refusal stays for both.
 */
export const cuesBlockEdits = (pkg) => hasUnanchoredCues(pkg) || (cuesOf(pkg).length > 0 && (pkg.editSettings?.captionOverride?.length ?? 0) > 0);
/** Throws today's refusal while a caption cannot follow (see cuesBlockEdits). */
export function assertCuesFollow(pkg, message, hint) {
  if (cuesBlockEdits(pkg)) throw invalid(message, hint);
}
function setCues(pkg, cues) {
  if (!cues.length && !cuesOf(pkg).length) return; // no hand-made captions: the package stays exactly as it was
  pkg.editSettings.captions = { ...pkg.editSettings.captions, cues };
}

const nextId = (taken) => {
  for (let n = 1; ; n += 1) if (!taken.has(`cq${n}`)) return `cq${n}`;
};

/**
 * The cues of a captions.set as they are saved. `anchoring` carries what the screen was given (`shown`: the projected list, ids
 * and times) and the clip. A cue that is the cue he was given (the same id, or no id and the same times) keeps its anchor and
 * its id, only its words may have changed (that clears its mark). A cue whose times he changed is tied to its words on the
 * clip now, else it is saved exactly as sent (no id, no anchor). While the draft's structure is not the clip's (`changed`) a cue
 * can only keep its words: a moved or new cue is refused, never guessed; with no time known (`waiting`) nothing is saved over
 * the list. Anchored cues he was never shown (their words are cut, or they are new in this draft) are kept.
 */
export function anchorSaved(previous, sent, anchoring) {
  const anchored = previous.filter((c) => c.anchor);
  if (anchoring?.waiting && anchored.length) throw invalid(anchoring.waiting, 'Try again in a moment.');
  const before = new Map(anchored.filter((c) => c.id).map((c) => [c.id, c]));
  const shown = anchoring?.shown;
  const shownOf = (id) => (shown ? shown.find((s) => s.id === id) : before.get(id));
  const sentIds = new Set(sent.flatMap((c) => (c.id ? [c.id] : [])));
  const taken = new Set([...before.keys(), ...sentIds]);
  const used = new Set();
  const same = (a, b) => Math.abs(a.start - b.start) <= SAME_TIME && Math.abs(a.end - b.end) <= SAME_TIME;
  let placed = null; // the words of the takes on the clip, worked out once for the whole list
  const saved = sent.map((cue) => {
    let old = cue.id ? before.get(cue.id) : null;
    if (!old && shown) {
      const hit = shown.find((s) => before.has(s.id) && !used.has(s.id) && !sentIds.has(s.id) && same(s, cue));
      old = hit ? before.get(hit.id) : null;
    }
    const at = old && shownOf(old.id);
    if (old && at && !used.has(old.id) && same(at, cue)) {
      used.add(old.id);
      const anchor = cue.text !== old.text && old.anchor.review ? cleared(old).anchor : old.anchor;
      return { ...cue, id: old.id, anchor };
    }
    if (anchoring?.changed && !previous.some((c) => !c.anchor && same(c, cue) && c.text === cue.text)) {
      throw invalid('Apply your other edits first, then move or add a caption: its words cannot be found yet.', 'The times in this list are the ones of the video as it plays now.');
    }
    if (anchoring?.clip && !anchoring.changed) placed ??= placeWords(anchoring.clip, anchoring.wordsByTake);
    const anchor = anchoring?.clip && !anchoring.changed ? anchorCue(cue, { ...anchoring, placed }) : null;
    if (!anchor) return cue;
    const id = cue.id && !before.has(cue.id) ? cue.id : nextId(taken);
    taken.add(id);
    return { ...cue, id, anchor };
  });
  if (!shown) return saved;
  const seen = new Set(shown.map((s) => s.id));
  return [...saved, ...anchored.filter((c) => !used.has(c.id) && !seen.has(c.id))];
}

// ---- the commands ----

const quote = (text) => `"${String(text).replace(/\s+/g, ' ').trim().slice(0, 50)}"`;

/** The mark of a cue: `review` and the sentence he reads (`why`). It lives in the cue itself, so it can never fill a list of notes. */
const marked = (cue, why) => ({ ...cue, anchor: { ...cue.anchor, review: true, why } });
const cleared = (cue) => {
  const { review: _r, why: _w, ...anchor } = cue.anchor;
  return { ...cue, anchor };
};
export const reviewSentence = (cue) => `Some words of the caption ${quote(cue.text)} are not in the video any more. Check its text.`;

/** The sentences of the marked captions of a package (draft notices): one for each cue with a mark. */
export const captionNotices = (pkg) => cuesOf(pkg).filter((c) => c.anchor?.review).map((c) => c.anchor.why ?? reviewSentence(c));

/** Marks the cues chosen by `pick` as needing a check, with `messageOf(cue)` as the sentence he reads. Returns nothing: edits pkg. */
function flag(pkg, pick, messageOf) {
  const cues = cuesOf(pkg);
  if (!cues.some(pick)) return;
  setCues(pkg, cues.map((c) => (pick(c) ? marked(c, messageOf(c)) : c)));
}

/** A point is removed: its captions go with it. No cue left: no list (an empty list would hide every generated caption). */
export function followRemoved(pkg) {
  const ids = new Set(pkg.scenes.map((s) => s.id));
  const cues = cuesOf(pkg);
  if (!cues.some((c) => c.anchor && !ids.has(c.anchor.sceneId))) return;
  const kept = cues.filter((c) => !c.anchor || ids.has(c.anchor.sceneId));
  if (kept.length) setCues(pkg, kept);
  else {
    const { cues: _gone, ...rest } = pkg.editSettings.captions;
    pkg.editSettings = { ...pkg.editSettings, captions: rest };
  }
}

/** A point is duplicated: the copy gets copies of its captions (new ids, its own anchor). */
export function followDuplicate(pkg, originalId, copyId) {
  const cues = cuesOf(pkg);
  const mine = cues.filter((c) => c.anchor?.sceneId === originalId);
  if (!mine.length) return;
  const taken = new Set(cues.map((c) => c.id).filter(Boolean));
  const copies = mine.map((c) => {
    const id = nextId(taken);
    taken.add(id);
    return { ...structuredClone(c), id, anchor: { ...structuredClone(c.anchor), sceneId: copyId } };
  });
  setCues(pkg, [...cues, ...copies]);
}

const inside = (lines, anchor) => lines.some((l) => anchor.from >= l.start - SAME_TIME && anchor.to <= l.end + SAME_TIME);

/** A point is split: a caption wholly inside the kept lines of one part goes with that part; the rest stay on the left, marked. */
export function followSplit(pkg, originalId, leftId, rightId) {
  const plan = pkg.takePlan;
  const linesOf = (sceneId, takeId) => (plan?.lines ?? []).filter((l) => l.sceneId === sceneId && l.status === 'kept' && l.takeId === takeId && l.end > l.start);
  const cues = cuesOf(pkg).map((c) => {
    if (c.anchor?.sceneId !== originalId) return c;
    const left = inside(linesOf(leftId, c.anchor.takeId), c.anchor);
    const right = inside(linesOf(rightId, c.anchor.takeId), c.anchor);
    return left === right ? marked({ ...c, anchor: { ...c.anchor, sceneId: leftId } }, `The caption ${quote(c.text)} runs across the split. Check where it should be.`) : right ? { ...c, anchor: { ...c.anchor, sceneId: rightId } } : c;
  });
  setCues(pkg, cues);
}

/**
 * A line is played from another take (or another stretch of the take): a caption of that line goes to the same words in the
 * new choice when they are there exactly once, else it is marked and named. `old` = the line before ({ sceneId, takeId, start,
 * end }); `chosen` = { takeId, firstWord, words } (the words of the new choice, the first one's index in the take).
 */
export function followLineTake(pkg, old, chosen) {
  const onLine = (c) => c.anchor?.sceneId === old.sceneId && c.anchor.takeId === old.takeId && c.anchor.from >= old.start - SAME_TIME && c.anchor.to <= old.end + SAME_TIME;
  // a caption of this point over this line and the next one: it cannot move with the line, and half of its words changed take
  const across = (c) => c.anchor?.sceneId === old.sceneId && c.anchor.takeId === old.takeId && !onLine(c) && c.anchor.to > old.start + SAME_TIME && c.anchor.from < old.end - SAME_TIME;
  const stream = chosen.words.flatMap((w, k) => tokensOf(w.text).map((t) => ({ t, k })));
  const found = (c) => {
    const want = c.anchor.heard.split(' ').filter(Boolean);
    if (!want.length || chosen.words.some((w) => w.est)) return [];
    const hits = [];
    for (let p = 0; p + want.length <= stream.length; p += 1) {
      if (want.every((t, j) => stream[p + j].t === t) && (p === 0 || stream[p - 1].k !== stream[p].k) && (p + want.length === stream.length || stream[p + want.length - 1].k !== stream[p + want.length].k)) hits.push([stream[p].k, stream[p + want.length - 1].k]);
    }
    return hits;
  };
  const cues = cuesOf(pkg);
  const moved = new Map();
  for (const c of cues.filter(onLine)) {
    const hits = found(c);
    if (hits.length === 1) {
      const [a, b] = hits[0];
      moved.set(c.id, { ...c, anchor: { ...c.anchor, takeId: chosen.takeId, firstWord: chosen.firstWord + a, lastWord: chosen.firstWord + b, from: chosen.words[a].start, to: chosen.words[b].end, heard: stream.filter((s) => s.k >= a && s.k <= b).map((s) => s.t).join(' ') } });
    }
  }
  setCues(pkg, cues.map((c) => moved.get(c.id) ?? c));
  flag(pkg, (c) => onLine(c) && !moved.has(c.id), (c) => `The caption ${quote(c.text)} could not be found in the new take without doubt. Check where it should be.`);
  flag(pkg, across, (c) => `The caption ${quote(c.text)} runs over two lines and one of them now comes from another take. Check where it should be.`);
}

/** The package after the words of a point were written again: its captions are marked (a new voice means new times). The input is not changed. */
export function followedLineWords(pkg, sceneId) {
  const copy = structuredClone(pkg);
  flag(copy, (c) => c.anchor?.sceneId === sceneId, (c) => `The words of this line changed. Check the caption ${quote(c.text)}.`);
  return copy;
}


// ---- how much of a caption's words the plan still plays ----

/** A pause between two kept lines of one point shorter than this (s) does not break a caption that runs over both. */
const BRIDGE = 1.5;
/** Overlaps shorter than this (s) are rounding of the word times, not a lost word. */
const SLACK = 0.02;

const merged = (ranges) => ranges.sort((a, b) => a[0] - b[0]).reduce((out, [x, y]) => {
  const last = out.at(-1);
  if (last && x <= last[1]) last[1] = Math.max(last[1], y);
  else out.push([x, y]);
  return out;
}, []);

/**
 * 'whole' | 'partial' | 'gone': how much of the words under an anchor the take plan plays in its point. The words are lost by a
 * word cut (counted by word), a line left out, or a line that now comes from another take (the stretch
 * of this take that no kept line of the point covers). An excluded range (take.exclude, a trim) is NOT counted: the join
 * only uses it to choose another telling of a line, and a line with no other telling keeps playing where it is (story-plan.js),
 * so what it does is not known before the join. A package whose plan has no lines cannot tell: 'whole'.
 */
export function spanState(pkg, anchor) {
  const plan = pkg.takePlan;
  if (!plan?.lines) return 'whole';
  const { from, to } = anchor;
  const mine = (l) => l.sceneId === anchor.sceneId && l.takeId === anchor.takeId && l.end > l.start;
  const kept = plan.lines.filter((l) => l.status === 'kept' && mine(l));
  const cover = merged(kept.map((l) => [l.start, l.end])).reduce((out, r) => {
    const last = out.at(-1);
    if (last && r[0] - last[1] <= BRIDGE) last[1] = r[1];
    else out.push([...r]);
    return out;
  }, []);
  const overlap = ([x, y]) => Math.max(0, Math.min(to, y) - Math.max(from, x));
  if (!kept.some((l) => overlap([l.start, l.end]) > SLACK)) return 'gone';
  const holes = plan.lines.filter((l) => l.status !== 'kept' && mine(l)).map((l) => [l.start, l.end]);
  const outside = [];
  let at = from;
  for (const [x, y] of cover) {
    if (x > at) outside.push([at, Math.min(x, to)]);
    at = Math.max(at, y);
  }
  if (at < to) outside.push([at, to]);
  const lost = merged([...holes, ...outside].map(([x, y]) => [Math.max(x, from), Math.min(y, to)]).filter(([x, y]) => y > x)).reduce((sum, [x, y]) => sum + (y - x), 0);
  const cutWords = new Set();
  for (const r of (plan.wordCuts ?? []).filter((w) => w.takeId === anchor.takeId).flatMap((w) => w.ranges)) {
    for (let i = Math.max(r.firstWord, anchor.firstWord); i <= Math.min(r.lastWord, anchor.lastWord); i += 1) cutWords.add(i);
  }
  if (cutWords.size === anchor.lastWord - anchor.firstWord + 1 || lost >= to - from - SLACK) return 'gone';
  return cutWords.size || lost > SLACK ? 'partial' : 'whole';
}

/**
 * After a command: a caption whose words went from all there to only some (a cut, a line or a range left out, a line from
 * another take) is marked; one whose words are all there again (the cut taken off, the line put back) loses its mark.
 * Only a change is acted on, so a caption the plan cannot judge is never marked by an unrelated command. Edits `pkg`.
 */
export function settleCues(before, pkg) {
  const cues = cuesOf(pkg);
  if (!cues.some((c) => c.anchor)) return;
  const was = new Map(cuesOf(before).filter((c) => c.anchor && c.id).map((c) => [c.id, c]));
  const next = cues.map((c) => {
    const old = c.anchor && was.get(c.id);
    if (!old) return c;
    const then = spanState(before, old.anchor);
    const now = spanState(pkg, c.anchor);
    if (now === then) return c;
    if (now === 'whole') return c.anchor.review ? cleared(c) : c;
    return now === 'partial' && !c.anchor.review ? marked(c, reviewSentence(c)) : c;
  });
  if (next.some((c, i) => c !== cues[i])) setCues(pkg, next);
}
