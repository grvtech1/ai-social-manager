// QC single tick (9 Nov 2026): the failing checks of a video and his one tick, "I watched this version and it is fine as it
// is". Pure at import (no document, no network). The server decides what may be ticked (GET /api/content/:id qcAccept:
// the failing taste checks with their findings, the hard ones with the plain reason, from src/qc/check-classes.js) and
// checks the tick again on approve; this file only shapes it for the page.
const freeze = Object.freeze;

/**
 * What a tick is given for: the render and every failing taste check with its finding. A tick kept under an older key (a
 * re-render, a check that fails another way, one more failing check) no longer counts. '' when there is nothing to tick.
 */
export function tickKey(d) {
  const a = d?.qcAccept;
  if (!a?.renderId || !Array.isArray(a.acceptable) || !a.acceptable.length) return '';
  return [a.renderId, ...a.acceptable.map((c) => `${c.id}:${c.finding}`)].join('|');
}

/** "9 Nov, 18:40" in his time zone ('' for a time that cannot be read). */
export function whenText(iso, tz) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return '';
  const opts = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  try {
    return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: tz }).format(t);
  } catch {
    return new Intl.DateTimeFormat('en-GB', opts).format(t);
  }
}

/**
 * The model of the failing checks and the tick, or null when there is nothing to say. chips(text) turns the moments a
 * finding names into seek chips (videos.api.js timeChips). tickedKey is the key he ticked under ('' = not ticked).
 * { hard, taste, canTick, ticked, staleTick, stale, accepted, versionNo }:
 *   hard     - [{ id, label, detail, fix, why, chips }] must be fixed; no tick is offered while one is there
 *   taste    - [{ id, label, detail, fix, chips }] his eyes decide; one tick covers all of them
 *   ticked   - he ticked for exactly what is shown now; staleTick - he ticked for something that changed since
 *   stale    - { when, count } his approval's tick no longer covers this version; accepted - { when, n, names } it does
 */
export function acceptModel(d, { tickedKey = '', tz, chips = () => [] } = {}) {
  const a = d?.qcAccept;
  if (!a) return null;
  const accepted = a.accepted ? freeze({ when: whenText(a.accepted.at, tz), n: a.accepted.checks.length, names: a.accepted.checks.map((c) => c.label).join(', ') }) : null;
  const stale = a.stale ? freeze({ when: whenText(a.stale.at, tz), count: a.stale.count }) : null;
  const byId = new Map((d.qc?.checks ?? []).map((c) => [c.id, c]));
  const row = (id, extra = {}) => {
    const c = byId.get(id);
    return freeze({ id, label: c?.label ?? extra.why ?? id, detail: c?.detail ?? '', fix: c?.fix ?? null, chips: chips(c?.detail ?? ''), ...extra });
  };
  const hard = (a.hard ?? []).map((h) => row(h.id, { why: h.why }));
  const taste = (a.acceptable ?? []).map((c) => row(c.id));
  if (!hard.length && !taste.length && !accepted && !stale) return null;
  const key = tickKey(d);
  const canTick = hard.length === 0 && taste.length > 0;
  return freeze({
    hard: freeze(hard), taste: freeze(taste), canTick,
    ticked: canTick && tickedKey !== '' && tickedKey === key,
    staleTick: tickedKey !== '' && tickedKey !== key,
    stale, accepted, versionNo: d.version?.version_no ?? 1,
  });
}

/** The tick for POST /api/content/:id/approve ({ renderId, checks: [{ id, finding }] }) while it matches what is shown, else null. */
export function acceptPayload(d, tickedKey) {
  const key = tickKey(d);
  if (!key || tickedKey !== key || (d.qcAccept.hard ?? []).length) return null;
  return { renderId: d.qcAccept.renderId, checks: d.qcAccept.acceptable.map(({ id, finding }) => ({ id, finding })) };
}
