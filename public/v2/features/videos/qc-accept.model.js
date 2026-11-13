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

// ---------- the screens (privacy.media): his own look, one box per flagged screen, not the tick ----------
export const PRIVACY_CHECK = 'privacy.media';
const NO_SCREENS = freeze({ key: '', groups: [] });
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** What his screen boxes were ticked for: the render, the finding and every flagged screen. '' when no screen waits. */
export function screensKey(d) {
  const p = d?.qcAccept?.privacy;
  if (!d?.qcAccept?.renderId || !Array.isArray(p?.groups) || !p.groups.length) return '';
  return [d.qcAccept.renderId, p.finding, ...p.groups.map((g) => g.key)].join('|');
}

/** The screen confirmation for POST approve ({ renderId, finding, groups }) once every screen is ticked for what is shown, else null. */
export function privacyPayload(d, screens = NO_SCREENS) {
  const key = screensKey(d);
  if (!key || screens?.key !== key) return null;
  const keys = d.qcAccept.privacy.groups.map((g) => g.key);
  return keys.every((k) => screens.groups.includes(k)) ? { renderId: d.qcAccept.renderId, finding: d.qcAccept.privacy.finding, groups: keys } : null;
}

// The screens model: each screen with its seek chips and whether its box is ticked; done when all are.
function screensModel(d, screens) {
  const p = d?.qcAccept?.privacy;
  if (!Array.isArray(p?.groups) || !p.groups.length) return null;
  const key = screensKey(d);
  const mine = new Set(screens?.key === key ? screens.groups : []);
  const groups = p.groups.map((g, index) => freeze({ ...g, index, checked: mine.has(g.key), chips: freeze((g.moments ?? []).filter((m) => Number.isFinite(m.start)).map((m) => freeze({ t: m.start, label: clock(m.start) }))) }));
  return freeze({ groups: freeze(groups), done: groups.every((g) => g.checked), stale: Boolean(screens?.key) && screens.key !== key });
}

const CLOSED = new Set(['uploading', 'published']);
const webLink = (u) => (/^https?:\/\/[^\s"'<>]+$/i.test(String(u ?? '')) ? String(u) : null);

/**
 * The pages this video quotes that the re-check flagged and only he may clear ("Page still says this", POST /api/content/:id/sources/:sid/confirm):
 * [{ id, title, url, note }]. Nothing once the video is going out or out. A removed page is not here: its source has to be replaced.
 */
export function sourcesToConfirm(d) {
  if (!Array.isArray(d?.sourceChecks) || CLOSED.has(d?.item?.state)) return freeze([]);
  const pkgSources = d.version?.package?.sources ?? [];
  return freeze(d.sourceChecks.filter((c) => c.confirmable).map((c) => {
    const s = pkgSources.find((x) => x.id === c.sourceId);
    return freeze({ id: c.sourceId, title: s?.title ?? s?.publisher ?? c.sourceId, url: webLink(s?.url), note: c.note ?? '' });
  }));
}

/** The hard checks still blocking: privacy.media leaves the list once every flagged screen is confirmed. */
const remainingHard = (d, screens) => (d?.qcAccept?.hard ?? []).filter((h) => !(h.id === PRIVACY_CHECK && privacyPayload(d, screens)));

/**
 * The model of the failing checks, the tick and the screens, or null when there is nothing to say. chips(text) turns the
 * moments a finding names into seek chips (videos.api.js timeChips). tickedKey is the key he ticked under ('' = not
 * ticked); screens = { key, groups } the screen boxes he ticked.
 * { hard, taste, canTick, ticked, staleTick, stale, accepted, privacy, screenChecked, screenStale, versionNo }:
 *   hard     - [{ id, label, detail, fix, why, chips }] must be fixed; no tick is offered while one is there
 *   taste    - [{ id, label, detail, fix, chips }] his eyes decide; one tick covers all of them
 *   ticked   - he ticked for exactly what is shown now; staleTick - he ticked for something that changed since
 *   stale    - { when, count } his approval's tick no longer covers this version; accepted - { when, n, names } it does
 *   privacy  - { groups, done, stale } the flagged screens with their evidence and boxes (privacy.media is not in hard
 *              while it has evidence: it has its own section, and leaves the blockers once every screen is confirmed)
 */
export function acceptModel(d, { tickedKey = '', screens = NO_SCREENS, tz, chips = () => [] } = {}) {
  const a = d?.qcAccept;
  if (!a) return null;
  const accepted = a.accepted ? freeze({ when: whenText(a.accepted.at, tz), n: a.accepted.checks.length, names: a.accepted.checks.map((c) => c.label).join(', ') }) : null;
  const stale = a.stale ? freeze({ when: whenText(a.stale.at, tz), count: a.stale.count }) : null;
  const screenChecked = a.screens?.checked ? freeze({ when: whenText(a.screens.checked.at, tz) }) : null;
  const screenStale = a.screens?.stale ? freeze({ when: whenText(a.screens.stale.at, tz) }) : null;
  const privacy = screensModel(d, screens);
  const byId = new Map((d.qc?.checks ?? []).map((c) => [c.id, c]));
  const row = (id, extra = {}) => {
    const c = byId.get(id);
    return freeze({ id, label: c?.label ?? extra.why ?? id, detail: c?.detail ?? '', fix: c?.fix ?? null, chips: chips(c?.detail ?? ''), ...extra });
  };
  const blocking = remainingHard(d, screens).map((h) => row(h.id, { why: h.why }));
  const screenRow = privacy ? blocking.find((h) => h.id === PRIVACY_CHECK) ?? null : null;
  const hard = blocking.filter((h) => h !== screenRow);
  const taste = (a.acceptable ?? []).map((c) => row(c.id));
  const sources = sourcesToConfirm(d);
  if (!blocking.length && !taste.length && !accepted && !stale && !privacy && !screenChecked && !screenStale && !sources.length) return null;
  const key = tickKey(d);
  const canTick = blocking.length === 0 && taste.length > 0;
  return freeze({
    hard: freeze(hard), taste: freeze(taste), canTick, screenRow, sources,
    ticked: canTick && tickedKey !== '' && tickedKey === key,
    staleTick: tickedKey !== '' && tickedKey !== key,
    stale, accepted, privacy, screenChecked, screenStale, versionNo: d.version?.version_no ?? 1,
  });
}

/** The tick for POST /api/content/:id/approve ({ renderId, checks: [{ id, finding }] }) while it matches what is shown, else null. */
export function acceptPayload(d, tickedKey, screens = NO_SCREENS) {
  const key = tickKey(d);
  if (!key || tickedKey !== key || remainingHard(d, screens).length) return null;
  return { renderId: d.qcAccept.renderId, checks: d.qcAccept.acceptable.map(({ id, finding }) => ({ id, finding })) };
}
