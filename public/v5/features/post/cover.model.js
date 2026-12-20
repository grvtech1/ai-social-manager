// App v5 P1A (PR 2): the cover choices on the Post screen. Pure and immutable.
// Input: GET /api/renders/:id/covers ({ renderId, chosen, chosenBy, runs: [{ run, candidates: [{ id, url }] }] }, runs newest first).
import { STRINGS } from '../../strings/en.js';

export const COVER_LIMIT = 5;

/** { renderId, items: [{ run, id, url, on }], aiPick: { reason } | null }: the newest set (at most 5), the chosen cover always shown. */
export function coverChoices(answer, { limit = COVER_LIMIT } = {}) {
  const runs = Array.isArray(answer?.runs) ? answer.runs : [];
  const chosen = answer?.chosen ?? null;
  const isChosen = (run, id) => Boolean(chosen && chosen.run === run && chosen.id === id);
  const newest = runs[0];
  const fromNewest = (Array.isArray(newest?.candidates) ? newest.candidates : [])
    .filter((c) => typeof c?.url === 'string' && c.url)
    .map((c) => ({ run: newest.run, id: c.id, url: c.url, ...(c.crop ? { crop: String(c.crop), checks: c.checks ?? null } : {}) })); // a crops run also names its crop and carries its check results
  const chosenItem = chosen && typeof chosen.url === 'string' && chosen.url && !fromNewest.some((c) => isChosen(c.run, c.id))
    ? [{ run: chosen.run, id: chosen.id, url: chosen.url }]
    : [];
  const items = [...chosenItem, ...fromNewest].slice(0, limit).map((c) => Object.freeze({ ...c, on: isChosen(c.run, c.id) }));
  const aiPick = chosen && answer?.chosenBy === 'ai' ? Object.freeze({ reason: STRINGS.cover.aiReason }) : null;
  return Object.freeze({ renderId: answer?.renderId ?? null, items: Object.freeze(items), aiPick });
}

const PICK_ID = /^pck_[a-z0-9]{10,20}$/;

/**
 * The open AI pick that made the cover now chosen (GET .../ai-picks?kind=cover): { pickId, revokesApproval } or null. With null the
 * Undo button clears the cover as before. `revokesApproval` is the server's word: when true, Undo asks first.
 */
export function coverUndo(picks, answer) {
  const chosen = answer?.chosen;
  if (!chosen || answer?.chosenBy !== 'ai' || !Array.isArray(picks)) return null;
  const pick = picks.find((p) => p?.kind === 'cover' && !p.undone && p.undoable === true && PICK_ID.test(String(p.id))
    && p.after?.run === chosen.run && p.after?.id === chosen.id);
  return pick ? Object.freeze({ pickId: pick.id, revokesApproval: pick.revokesApproval === true }) : null;
}

/** The words printed on new covers: the package's cover text, else the video title (the server checks the length). */
export const coverLine = (pkg, title) => String(pkg?.cover?.text ?? '').trim() || String(title ?? '').trim();
