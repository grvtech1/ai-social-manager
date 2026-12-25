// Pure: what the editor commands do with hand-made captions (editSettings.captions.cues) so that a caption stays on its words.
// Output times are never computed here (a command has no joined clip): the commands keep the ANCHORS true, and
// src/edit/caption-anchors.js puts them on the timeline where the clip is known (render, GET editor/captions).
// Every function returns new objects; nothing is changed in place except where the name says `pkg` is edited (as the
// other editor commands edit their draft copy).
import { anchorCue } from '../edit/caption-anchors.js';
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
  return sent.map((cue) => {
    const old = cue.id ? before.get(cue.id) : null;
    if (old && Math.abs(old.start - cue.start) <= SAME_TIME && Math.abs(old.end - cue.end) <= SAME_TIME) return { ...cue, anchor: old.anchor };
    const anchor = anchoring ? anchorCue(cue, anchoring) : null;
    if (!anchor) return cue;
    const id = cue.id ?? nextId(taken);
    taken.add(id);
    return { ...cue, id, anchor };
  });
}
