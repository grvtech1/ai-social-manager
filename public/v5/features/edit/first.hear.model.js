// Listening to the lines of a question, one after another (first.hear.js plays them). Pure: a session is a value, each
// step gives a new one. Pieces are stretches of the player's own time; they may stand in any order.
import { HEAR_RATE } from './first.model.js';

const RUN_ON = 1 * HEAR_RATE; // s of the talk: a press in the first second of the next line means the line before
const HEARD = 0.8; // so much of a line played counts as heard
const JUMP = 0.5; // s: more than this between two frames was no playing

/** kind: a question ('again', 'side', 'unheard'), 'out' (what was cut) or 'one' (a single line). pieces: [{ id, from, to, rate }]. */
export const startHearing = (kind, pieces) => ({ kind, pieces, at: 0, kept: [], ranOn: false, aside: null, last: null, seconds: pieces.map(() => 0) });

/** What plays now: a stretch he asked for in between, else the line it is at. */
export const pieceOf = (h) => h.aside ?? h.pieces[h.at];
export const endsInCuts = (h) => ['again', 'side', 'unheard'].includes(h.kind);

/** The stretch played to its end: the session goes on (to pieceOf().from), or is over (null). */
export function goOn(h, { ranOn = true } = {}) {
  if (h.aside) return { ...h, aside: null, ranOn: false, last: null };
  return h.at + 1 < h.pieces.length ? { ...h, at: h.at + 1, ranOn, last: null } : null;
}

/** Another line in between (the one it is like), then this line again from its start. */
export const hearAside = (h, piece) => ({ ...h, aside: piece, last: null });

/** The line a press on "Keep this one" means at time t. */
export function keepTarget(h, t) {
  const before = h.pieces[h.at - 1];
  const early = h.ranOn && !h.aside && t - h.pieces[h.at].from < RUN_ON;
  return early && before && !h.kept.includes(before.id) ? before.id : h.pieces[h.at].id;
}
export function keepAt(h, t) {
  const id = keepTarget(h, t);
  return { ...h, kept: h.kept.includes(id) ? h.kept.filter((x) => x !== id) : [...h.kept, id] };
}

/** The player is at t: the seconds of this line that were really played. */
export function playedTo(h, t) {
  const step = h.last === null ? 0 : t - h.last;
  const counts = !h.aside && step > 0 && step < JUMP;
  return { ...h, last: t, seconds: counts ? h.seconds.map((s, i) => (i === h.at ? s + step : s)) : h.seconds };
}

/** t is not in the stretch that plays: somebody moved the player. */
export const isAway = (h, t) => { const p = pieceOf(h); return t < p.from - JUMP || t > p.to + JUMP; };
/** t is at the end of the stretch (a file that ends stops by itself, before the next frame is asked for). */
export const isAtEnd = (h, t) => t >= pieceOf(h).to - 0.05;

const length = (p) => p.to - p.from;
/** 0 to 1: how far it is through all the lines. */
export function progressOf(h, t) {
  const all = h.pieces.reduce((n, p) => n + length(p), 0);
  const done = h.pieces.slice(0, h.at).reduce((n, p) => n + length(p), 0);
  const here = h.aside ? 0 : Math.max(0, Math.min(length(h.pieces[h.at]), t - h.pieces[h.at].from));
  return all > 0 ? (done + here) / all : 0;
}

export const heardLines = (h) => h.pieces.filter((p, i) => h.seconds[i] >= HEARD * length(p)).map((p) => p.id);

/** All have played: what he kept stays, the rest leaves; only lines that are still asked about (`open`: their ids). */
export const answerOf = (h, open) => ({
  drop: h.pieces.map((p) => p.id).filter((id) => open.includes(id) && !h.kept.includes(id)),
  keep: h.kept.filter((id) => open.includes(id)),
});
