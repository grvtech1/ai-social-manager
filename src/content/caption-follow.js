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
/** Throws today's refusal while any cue has no anchor. */
export function assertCuesFollow(pkg, message, hint) {
  if (hasUnanchoredCues(pkg)) throw invalid(message, hint);
}
function setCues(pkg, cues) {
  if (!cues.length && !cuesOf(pkg).length) return; // no hand-made captions: the package stays exactly as it was
  pkg.editSettings.captions = { ...pkg.editSettings.captions, cues };
}

const nextId = (taken) => {
  for (let n = 1; ; n += 1) if (!taken.has(`cq${n}`)) return `cq${n}`;
};

/**
 * The cues of a captions.set as they are saved. A cue that arrives with the id of an anchored cue and the same times keeps that
 * anchor (only its text may have changed: his spelling); any other cue is tied to its words now when the clip says where
 * they are (`anchoring` = { clip, wordsByTake }, or none), else it is saved exactly as sent (no id, no anchor).
 */
export function anchorSaved(previous, sent, anchoring) {
  const before = new Map(previous.filter((c) => c.id && c.anchor).map((c) => [c.id, c]));
  const taken = new Set([...before.keys(), ...sent.flatMap((c) => (c.id ? [c.id] : []))]);
  let placed = null; // the words of the takes on the clip, worked out once for the whole list
  return sent.map((cue) => {
    const old = cue.id ? before.get(cue.id) : null;
    if (old && Math.abs(old.start - cue.start) <= SAME_TIME && Math.abs(old.end - cue.end) <= SAME_TIME) return { ...cue, anchor: old.anchor };
    if (anchoring) placed ??= placeWords(anchoring.clip, anchoring.wordsByTake);
    const anchor = anchoring ? anchorCue(cue, { ...anchoring, placed }) : null;
    if (!anchor) return cue;
    const id = cue.id ?? nextId(taken);
    taken.add(id);
    return { ...cue, id, anchor };
  });
}

// ---- the commands ----

const quote = (text) => `"${String(text).replace(/\s+/g, ' ').trim().slice(0, 50)}"`;
const bare = (word) => String(word ?? '').replace(/[.,!?;:]+$/g, '');
const MAX_NOTES = 50;

/** The draft's notice list gets one plain sentence about a caption (the list keeps at most 50; the cue's own flag is the record). */
function addNote(pkg, sceneId, message) {
  const notes = pkg.editNotes ?? [];
  if (notes.length >= MAX_NOTES || notes.some((n) => n.code === 'caption_review' && n.sceneId === sceneId && n.message === message)) return;
  pkg.editNotes = [...notes, { code: 'caption_review', sceneId, message }];
}

/** Marks the cues chosen by `pick` as needing a check, with `messageOf(cue)` as the sentence he reads. Returns nothing: edits pkg. */
function flag(pkg, pick, messageOf) {
  const cues = cuesOf(pkg);
  if (!cues.some(pick)) return;
  setCues(pkg, cues.map((c) => {
    if (!pick(c)) return c;
    addNote(pkg, c.anchor.sceneId, messageOf(c));
    return { ...c, anchor: { ...c.anchor, review: true } };
  }));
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
    return left === right ? { ...c, anchor: { ...c.anchor, review: true, sceneId: leftId } } : right ? { ...c, anchor: { ...c.anchor, sceneId: rightId } } : c;
  });
  setCues(pkg, cues);
  for (const c of cues) {
    if (c.anchor?.review && c.anchor.sceneId === leftId) addNote(pkg, leftId, `The caption ${quote(c.text)} runs across the split. Check where it should be.`);
  }
}

/** Words of a take are cut: a caption with only some of its words cut is marked and names them; all cut, or none, changes nothing. */
export function followWordCut(pkg, command, words = []) {
  if (!command.cut) return;
  const cut = (i) => command.ranges.some((r) => i >= r.firstWord && i <= r.lastWord);
  const mine = (c) => c.anchor?.takeId === command.takeId;
  const gone = (c) => {
    const span = Array.from({ length: c.anchor.lastWord - c.anchor.firstWord + 1 }, (_, k) => c.anchor.firstWord + k);
    return span.filter(cut);
  };
  flag(pkg, (c) => {
    if (!mine(c)) return false;
    const hit = gone(c);
    return hit.length > 0 && hit.length < c.anchor.lastWord - c.anchor.firstWord + 1;
  }, (c) => {
    const names = gone(c).map((i) => bare(words[i]?.text)).filter(Boolean);
    return `Some words of the caption ${quote(c.text)} were cut${names.length ? ` (${names.slice(0, 5).map((n) => `"${n}"`).join(', ')})` : ''}. Check its text.`;
  });
}

/**
 * A line is played from another take (or another stretch of the take): a caption of that line goes to the same words in the
 * new choice when they are there exactly once, else it is marked and named. `old` = the line before ({ sceneId, takeId, start,
 * end }); `chosen` = { takeId, firstWord, words } (the words of the new choice, the first one's index in the take).
 */
export function followLineTake(pkg, old, chosen) {
  const onLine = (c) => c.anchor?.sceneId === old.sceneId && c.anchor.takeId === old.takeId && c.anchor.from >= old.start - SAME_TIME && c.anchor.to <= old.end + SAME_TIME;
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
}

/** The package after the words of a point were written again: its captions are marked (a new voice means new times). The input is not changed. */
export function followedLineWords(pkg, sceneId) {
  const copy = structuredClone(pkg);
  flag(copy, (c) => c.anchor?.sceneId === sceneId, (c) => `The words of this line changed. Check the caption ${quote(c.text)}.`);
  return copy;
}

/**
 * Stretches of a take (transcript clock) are left out of the video (a line left out, an excluded range, a trim): a caption
 * that stood only on those words is hidden by the projection; one that loses only some of its words is marked and named.
 */
export function followLeftOut(pkg, takeId, ranges) {
  const touched = (a) => ranges.some((r) => r.to > a.from + SAME_TIME && r.from < a.to - SAME_TIME);
  const whole = (a) => ranges.some((r) => r.from <= a.from + SAME_TIME && r.to >= a.to - SAME_TIME);
  flag(pkg, (c) => c.anchor?.takeId === takeId && touched(c.anchor) && !whole(c.anchor),
    (c) => `Some words of the caption ${quote(c.text)} were left out of the video. Check its text.`);
}
