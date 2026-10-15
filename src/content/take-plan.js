// The plan for joining his takes (AI Edit plan, stage 4). Every attempt at every point is found and
// scored from the transcripts (src/media/takes.js) and the best ones are chosen together
// (take-choice.js); where this PC measured his face, a small picture part (eyes on the lens, eyes
// open, a sharp face) joins each score, and where his face sits says how far a cut between takes
// jumps. Then the AI — on the transcripts only, never his face, voice or those face measures — may pick
// between a point's best attempts and say which words he added beyond the script are worth keeping.
// Its answer is checked (it can only pick attempts that exist); without it the machine's choice
// stands, and every added run is kept (his own words are not cut unless he or the AI says so).
import { z } from 'zod';
import { UNTRUSTED_RULE, untrusted } from '../ai/llm.js';
import { findAttempts, saidTokens, scriptTokens } from '../media/takes.js';
import { chooseTakes } from '../media/take-choice.js';
import { lookDiff } from '../media/take-measure.js';
import { faceJump, faceOver, faceSpot, pictureOf } from '../media/take-face.js';
import { truncate } from '../core/util.js';

const TOP = 3;
// The picture's part of an attempt's score: a weak picture costs at most a tenth (the words come first).
const PICTURE_SHARE = 0.1;
const reviewSchema = z.object({
  points: z.array(z.object({
    sceneId: z.string().max(40),
    pick: z.number().int().min(0).max(TOP - 1),
    dropAdded: z.array(z.number().int().min(0).max(9)).max(10).optional(),
    why: z.string().max(400).optional(),
  })).max(12),
});

const said = (take, a) => saidTokens(take.words).slice(a.from, a.to + 1).map((w) => w.text).join(' ');
const r3 = (x) => Math.round(x * 1000) / 1000;
const brief = (a) => ({ takeId: a.takeId, start: r3(a.start), end: r3(a.end), score: a.score });

/**
 * The point's script words an attempt does not say. Said words the attempt was widened over at
 * either end stand for its first or last words (misheard, not missing).
 */
export function missingWords(narration, a) {
  const point = scriptTokens(narration);
  if (!a.pairs?.length) return point.map((t) => t.text).slice(0, 20);
  const said = new Set(a.pairs.map(([i]) => i));
  const first = a.pairs[0][0];
  const last = a.pairs.at(-1)[0];
  const lead = a.core ? Math.max(0, a.core[0] - a.from) : 0;
  const tail = a.core ? Math.max(0, a.to - a.core[1]) : 0;
  return point.filter((_, i) => !said.has(i) && !(i < first && i >= first - lead) && !(i > last && i <= last + tail)).map((t) => t.text).slice(0, 20);
}

/** How an attempt says its line: { coverage, ended, fillers, repeats, missing }. */
const saidOf = (a, scene) => ({
  coverage: a.coverage, ended: a.ended, fillers: Math.min(99, a.fillers), repeats: Math.min(99, a.repeats), missing: missingWords(scene?.narration ?? '', a).map((w) => truncate(w, 40)),
  ...(a.face ? { onLens: a.face.onLens, shut: a.face.shut } : {}),
});
const run = (x) => ({ start: r3(x.start), end: r3(x.end), text: truncate(x.text, 200) });

/** The review prompt: each point's line and its best attempts as he said them, with the machine's notes. */
function reviewPrompts(scenes, picks, takesById, preferences = []) {
  const system = [
    'You choose, for each point of a short talking-head video, which recorded attempt of the creator to use. You see only transcripts and machine scores, never the video.',
    UNTRUSTED_RULE,
    'Prefer the attempt that says the whole line and finishes it, without a stumble, a restart, a filler or a correction, at a natural pace. Words he added beyond the script are fine when they add something real (an aside, an example, emphasis); they should go when they are a false start, a correction, a digression or a repeat.',
    'Answer for every point: "pick" (the attempt index), "dropAdded" (indices of the added runs of the picked attempt to leave out; omit to keep all), "why" (one short plain sentence).',
    ...(preferences.length ? ['THE CREATOR\'S STANDING PREFERENCES (from his earlier decisions)', ...preferences.map((p) => `- ${p}`)] : []),
  ].join('\n');
  const user = scenes.map((s) => {
    const p = picks.find((x) => x.sceneId === s.id);
    const options = [p.attempt, ...p.alternatives].filter(Boolean).slice(0, TOP);
    if (!options.length) return null;
    return [`POINT sceneId=${s.id} role=${s.role}`, `SCRIPT: ${s.narration}`, ...options.map((a, k) => [
      untrusted('attempt', { index: String(k), score: String(a.textScore ?? a.score) }, [said(takesById[a.takeId], a), ...a.added.map((r, i) => `added run ${i}: "${truncate(r.text, 160)}"`)].join('\n')),
      `  machine: coverage ${a.coverage}, finished ${a.ended ? 'yes' : 'no'}, fillers ${a.fillers}, repeats ${a.repeats}, long pauses ${a.gaps}, ${a.wps} words/s`,
    ].join('\n'))].join('\n');
  }).filter(Boolean).join('\n\n');
  return { system, user };
}

/** An attempt with its picture measured (eyes on the lens, eyes open, sharp) folded into its score; as it is without a face scan. */
function withPicture(a, scan) {
  const face = faceOver(scan, a.start, a.end);
  const picture = pictureOf(face);
  if (picture === null) return a;
  // textScore: the transcript-only score, the one the AI review is shown (it reads transcripts only).
  return { ...a, face, textScore: a.score, score: Math.round(a.score * (1 - PICTURE_SHARE + PICTURE_SHARE * picture) * 1000) / 1000 };
}

/**
 * The plan: { by, points: [{ sceneId, takeId|null, start, end, score, why, added, drop, alternatives }] }.
 * takes: [{ id, words, look, sound }] (only takes with a transcript); exclude: { [takeId]: [{ from, to }] };
 * call: an AI structured call (the AI Edit settings), or null for the machine's choice only.
 */
export async function planTakes({ scenes, takes, exclude = {}, call = null, log = () => {}, preferences = [] }) {
  const takesById = Object.fromEntries(takes.map((t) => [t.id, t]));
  const attempts = [];
  for (const take of takes) {
    attempts.push(...findAttempts(scenes, [take]).map((a) => withPicture(a, take.face)));
    await new Promise((r) => setImmediate(r));
  }
  const spots = Object.fromEntries(takes.map((t) => [t.id, faceSpot(t.face)]));
  // How far a cut between two takes jumps: where his face sits when both were measured, else (and
  // for the light) the tiny grey picture of each.
  const framing = (a, b) => {
    const look = lookDiff(takesById[a]?.look, takesById[b]?.look);
    const face = faceJump(spots[a], spots[b]);
    return face === null ? look : Math.max(face, 0.5 * look);
  };
  const picks = chooseTakes(scenes, attempts, { exclude, framing });
  let review = null;
  let by = 'machine';
  if (call && picks.some((p) => p.attempt)) {
    try {
      const { system, user } = reviewPrompts(scenes, picks, takesById, preferences);
      const res = await call({ task: 'take_review', system, user, schema: reviewSchema, schemaName: 'take-review.v1' });
      review = new Map(res.data.points.map((p) => [p.sceneId, p]));
      by = `ai:${res.provider}/${res.model}`;
    } catch (err) {
      log(`take review AI unavailable (${err.message}): the machine's choice stands`, null, 'warn');
    }
  }
  const sceneById = Object.fromEntries(scenes.map((s) => [s.id, s]));
  const points = picks.map((p) => {
    const options = [p.attempt, ...p.alternatives].filter(Boolean).slice(0, TOP);
    const r = review?.get(p.sceneId);
    const chosen = r && options[r.pick] ? options[r.pick] : p.attempt;
    if (!chosen) return { sceneId: p.sceneId, takeId: null, start: 0, end: 0, score: 0, why: 'No take has this point: record it again.', added: [], drop: [], alternatives: [] };
    const drops = new Set((r && options[r.pick] ? r.dropAdded ?? [] : []).filter((i) => i < chosen.added.length));
    return {
      sceneId: p.sceneId,
      ...brief(chosen),
      why: truncate(r?.why?.trim() || `Score ${chosen.score}: ${Math.round(chosen.coverage * 100)}% of the line${chosen.ended ? ', finished' : ', not finished'}${chosen.fillers ? `, ${chosen.fillers} filler(s)` : ''}${chosen.repeats ? `, ${chosen.repeats} repeat(s)` : ''}.`, 200),
      added: chosen.added.filter((_, i) => !drops.has(i)).map(run),
      drop: chosen.added.filter((_, i) => drops.has(i)).map(run),
      alternatives: options.filter((a) => a !== chosen).map((a) => ({ ...brief(a), added: a.added.map(run), said: saidOf(a, sceneById[p.sceneId]) })),
      said: saidOf(chosen, sceneById[p.sceneId]),
    };
  });
  return { by, points };
}
