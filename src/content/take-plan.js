// The plan for joining his takes (AI Edit plan, stage 4). Every attempt at every point is found and
// scored from the transcripts (src/media/takes.js) and the best ones are chosen together
// (take-choice.js). Then the AI — on the transcripts only, never his face or voice — may pick
// between a point's best attempts and say which words he added beyond the script are worth keeping.
// Its answer is checked (it can only pick attempts that exist); without it the machine's choice
// stands, and every added run is kept (his own words are not cut unless he or the AI says so).
import { z } from 'zod';
import { UNTRUSTED_RULE, untrusted } from '../ai/llm.js';
import { findAttempts, saidTokens } from '../media/takes.js';
import { chooseTakes } from '../media/take-choice.js';
import { lookDiff } from '../media/take-measure.js';
import { truncate } from '../core/util.js';

const TOP = 3;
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
      untrusted('attempt', { index: String(k), score: String(a.score) }, [said(takesById[a.takeId], a), ...a.added.map((r, i) => `added run ${i}: "${truncate(r.text, 160)}"`)].join('\n')),
      `  machine: coverage ${a.coverage}, finished ${a.ended ? 'yes' : 'no'}, fillers ${a.fillers}, repeats ${a.repeats}, long pauses ${a.gaps}, ${a.wps} words/s`,
    ].join('\n'))].join('\n');
  }).filter(Boolean).join('\n\n');
  return { system, user };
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
    attempts.push(...findAttempts(scenes, [take]));
    await new Promise((r) => setImmediate(r));
  }
  const framing = (a, b) => lookDiff(takesById[a]?.look, takesById[b]?.look);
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
      alternatives: options.filter((a) => a !== chosen).map((a) => ({ ...brief(a), added: a.added.map(run) })),
    };
  });
  return { by, points };
}
