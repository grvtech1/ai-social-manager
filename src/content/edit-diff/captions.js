// Caption changes: text and timing of single cues (word by word), and style and position fields.
import { makeItem, orNull, sameValue } from './shared.js';

const STYLE_FIELDS = ['style', 'fontSize', 'maxWordsPerChunk', 'maxLines', 'highlightStyle', 'kinetic', 'position'];
const ms = (seconds) => Math.round(seconds * 1000);
const tokens = (text) => text.split(/\s+/).filter(Boolean);

/** Old text against new text as same / removed / added words (longest common subsequence). */
export function diffWords(oldText, newText) {
  const a = tokens(oldText);
  const b = tokens(newText);
  const common = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
  }
  const out = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { out.push({ op: 'same', text: a[i] }); i += 1; j += 1; }
    else if (common[i + 1][j] >= common[i][j + 1]) { out.push({ op: 'removed', text: a[i] }); i += 1; }
    else { out.push({ op: 'added', text: b[j] }); j += 1; }
  }
  return [...out, ...a.slice(i).map((text) => ({ op: 'removed', text })), ...b.slice(j).map((text) => ({ op: 'added', text }))];
}

const NOWHERE = { type: 'none' };
const cueAt = (cue) => (cue ? { type: 'cue', startMs: cue.startMs, endMs: cue.endMs } : NOWHERE);

function cueItem({ id, index, before, after, command }) {
  const textChanged = before?.text !== after?.text;
  return makeItem({
    id, kind: 'captions_text', labelKey: textChanged ? 'diff.captions.text' : 'diff.captions.time', cueIndex: index, command, before, after,
    words: before && after && textChanged ? diffWords(before.text, after.text) : [],
    // Every caption wording change is checked against what he says (owner decision D4).
    checkAgainstVoice: textChanged && after != null,
    // The old place on the old clock; the new place (the cue may have moved) on the new clock.
    at: cueAt(before), atNew: cueAt(after),
  });
}

const timed = (cue) => (cue ? { text: cue.text, startMs: ms(cue.start), endMs: ms(cue.end) } : null);
const pickOverride = (entry) => (entry ? { text: entry.text, startMs: entry.startMs, endMs: entry.endMs } : null);

function overrideItems(before, after, ctx) {
  const was = new Map((before.editSettings?.captionOverride ?? []).map((o) => [o.cueIndex, o]));
  const now = new Map((after.editSettings?.captionOverride ?? []).map((o) => [o.cueIndex, o]));
  const indexes = [...new Set([...was.keys(), ...now.keys()])].sort((x, y) => x - y);
  return indexes.flatMap((index) => {
    const render = timed(ctx.cues?.[index]);
    const old = pickOverride(was.get(index)) ?? render;
    const next = pickOverride(now.get(index)) ?? render;
    if (sameValue(old, next)) return [];
    return [cueItem({ id: `captions:override:${index}`, index, before: old, after: next, command: now.has(index) ? 'caption.override' : null })];
  });
}

/**
 * Cues of the old and new list that are the same cue: by id when both have one, else same start and text, then same start
 * (the text was edited), then same text (it moved). So one cue inserted at the start is one addition, not 400 changes.
 */
function matchCues(was, now) {
  const pairs = [];
  const [usedOld, usedNew] = [new Set(), new Set()];
  const pass = (keyOf) => {
    const open = new Map();
    was.forEach((cue, i) => { const key = keyOf(cue); if (!usedOld.has(i) && key != null) open.set(key, [...(open.get(key) ?? []), i]); });
    now.forEach((cue, j) => {
      const i = usedNew.has(j) || keyOf(cue) == null ? undefined : open.get(keyOf(cue))?.shift();
      if (i !== undefined) { usedOld.add(i); usedNew.add(j); pairs.push([i, j]); }
    });
  };
  [(c) => c.id ?? null, (c) => `${c.start}|${c.text}`, (c) => String(c.start), (c) => c.text].forEach(pass);
  return {
    pairs,
    removed: was.flatMap((_, i) => (usedOld.has(i) ? [] : [i])),
    added: now.flatMap((_, j) => (usedNew.has(j) ? [] : [j])),
  };
}

function cueListItems(before, after) {
  const was = before.editSettings?.captions?.cues ?? [];
  const now = after.editSettings?.captions?.cues ?? [];
  if (!was.length && !now.length) return [];
  if (!was.length || !now.length) {
    return [makeItem({
      id: 'captions:cues', kind: 'captions_text', labelKey: 'diff.captions.cues_set', command: 'captions.set', before: { count: was.length }, after: { count: now.length },
      words: [], checkAgainstVoice: now.length > 0, at: { type: 'whole' },
    })];
  }
  const { pairs, removed, added } = matchCues(was, now);
  const changed = pairs.flatMap(([i, j]) => {
    const [old, next] = [timed(was[i]), timed(now[j])];
    return sameValue(old, next) ? [] : [cueItem({ id: `captions:cue:${j}`, index: j, before: old, after: next, command: 'captions.set' })];
  });
  const gone = removed.map((i) => cueItem({ id: `captions:cue:removed:${i}`, index: i, before: timed(was[i]), after: null, command: 'captions.set' }));
  const fresh = added.map((j) => cueItem({ id: `captions:cue:added:${j}`, index: j, before: null, after: timed(now[j]), command: 'captions.set' }));
  return [...changed, ...gone, ...fresh].sort((a, b) => a.cueIndex - b.cueIndex);
}

/** The sentences that show other words than he says, or no caption (editSettings.captions.lines, ../caption-lines.js). */
function lineItems(before, after) {
  const entries = (pkg) => new Map((pkg.editSettings?.captions?.lines ?? []).map((e) => [e.lineId, e]));
  const [was, now] = [entries(before), entries(after)];
  // What the entry changes on screen, without its move in time: an entry that only moves says nothing about the words.
  const words = ({ shift: _s, ...e } = {}) => (e.text || e.hide ? e : null);
  return [...new Set([...was.keys(), ...now.keys()])].flatMap((lineId) => {
    const [old, next] = [was.get(lineId), now.get(lineId)];
    const sceneId = (after.takePlan?.lines ?? []).find((l) => l.id === lineId)?.sceneId ?? null;
    const item = (more) => makeItem({ kind: 'captions_text', command: 'caption.line', sceneId, at: sceneId ? { type: 'scene', sceneId } : { type: 'whole' }, ...more });
    const [from, to] = [old?.shift ?? 0, next?.shift ?? 0];
    const moved = from === to ? [] : [item({ id: `captions:line:${lineId}:time`, labelKey: 'diff.captions.time', before: { shift: from }, after: { shift: to } })];
    if (sameValue(words(old), words(next))) return moved;
    const said = (next ?? old).from ?? (next ?? old).was;
    const shown = (e) => (e?.hide ? null : { text: e?.text ?? said });
    const [a, b] = [shown(old), shown(next)];
    return [item({
      id: `captions:line:${lineId}`, labelKey: 'diff.captions.text', before: a, after: b,
      words: a && b ? diffWords(a.text, b.text) : [], checkAgainstVoice: Boolean(next?.text && !next.hide),
    }), ...moved];
  });
}

export const diffCaptionsText = (before, after, ctx) => [...overrideItems(before, after, ctx), ...cueListItems(before, after), ...lineItems(before, after)];

export function diffCaptionsStyle(before, after) {
  const was = before.editSettings?.captions ?? {};
  const now = after.editSettings?.captions ?? {};
  return STYLE_FIELDS.filter((field) => !sameValue(was[field], now[field])).map((field) => makeItem({
    id: `captions:${field}`, kind: 'captions_style', labelKey: `diff.captions.${field === 'position' ? 'position' : 'style'}`, field,
    command: field === 'position' ? 'caption.position' : 'captions.set', before: orNull(was[field]), after: orNull(now[field]), at: { type: 'whole' },
  }));
}
