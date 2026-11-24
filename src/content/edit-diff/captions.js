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

function cueItem({ id, index, before, after, command }) {
  const textChanged = before?.text !== after?.text;
  const place = before ?? after;
  return makeItem({
    id, kind: 'captions_text', labelKey: textChanged ? 'diff.captions.text' : 'diff.captions.time', cueIndex: index, command, before, after,
    words: before && after && textChanged ? diffWords(before.text, after.text) : [],
    // Every caption wording change is checked against what he says (owner decision D4).
    checkAgainstVoice: textChanged && after != null,
    at: { type: 'cue', startMs: place.startMs, endMs: place.endMs },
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
  const items = [];
  for (let i = 0; i < Math.max(was.length, now.length); i += 1) {
    const old = timed(was[i]);
    const next = timed(now[i]);
    if (!sameValue(old, next)) items.push(cueItem({ id: `captions:cue:${i}`, index: i, before: old, after: next, command: 'captions.set' }));
  }
  return items;
}

export const diffCaptionsText = (before, after, ctx) => [...overrideItems(before, after, ctx), ...cueListItems(before, after)];

export function diffCaptionsStyle(before, after) {
  const was = before.editSettings?.captions ?? {};
  const now = after.editSettings?.captions ?? {};
  return STYLE_FIELDS.filter((field) => !sameValue(was[field], now[field])).map((field) => makeItem({
    id: `captions:${field}`, kind: 'captions_style', labelKey: `diff.captions.${field === 'position' ? 'position' : 'style'}`, field,
    command: field === 'position' ? 'caption.position' : 'captions.set', before: orNull(was[field]), after: orNull(now[field]), at: { type: 'whole' },
  }));
}
