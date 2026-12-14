// W0.4 F3 acceptance logic: replays the historical missed slots on a COPY of the database with a FAKED clock and checks the
// offers against an oracle written as plain SQL (not the module's own code), and that nothing was published. Used by
// scripts/acceptance/w04-catch-up.mjs (the copy of the real database) and by test/w04-catch-up-acceptance.test.js (a fixture).
// Nothing here reads the real clock: every time is the faked one that is passed in. Nothing publishes: no worker, no click, no
// adapter, and the network is replaced by a stub that fails the run if anything calls it.
import crypto from 'node:crypto';
import { openDatabase } from '../../src/db/database.js';
import { getSettings } from '../../src/core/settings.js';
import { catchUpOffers } from '../../src/publishing/catch-up.js';

const HOUR = 3_600_000;
const WINDOW_MS = 12 * HOUR; // the rule's own number, not the module's constant
const iso = (ms) => new Date(ms).toISOString();
/** After each miss: just after it (before any retry of his), one hour later, and either side of the 12 hour end of the offer. */
export const STOPS = Object.freeze([{ label: 'miss + 5 s', ms: 5_000 }, { label: 'miss + 1 h', ms: HOUR }, { label: 'miss + 11 h 59 min', ms: 12 * HOUR - 60_000 }, { label: 'miss + 12 h 1 min', ms: 12 * HOUR + 60_000 }]);

// The rules again, as one SQL statement over the attempts, approvals and posts. `live` adds what only today can say.
function oracle(db, platforms, tMs, { live }) {
  const marks = platforms.map(() => '?').join(', ') || "''";
  return db.all(`SELECT a.post_id || '@' || a.finished_at AS key
    FROM publish_attempts a JOIN posts p ON p.id = a.post_id JOIN approvals ap ON ap.id = p.approval_id
    WHERE a.outcome = 'missed' AND a.finished_at IS NOT NULL AND a.finished_at <= ? AND a.finished_at > ?
      AND NOT EXISTS (SELECT 1 FROM publish_attempts b WHERE b.post_id = a.post_id AND b.id > a.id AND b.started_at <= ?)
      AND (ap.revoked_at IS NULL OR ap.revoked_at > ?)
      AND (p.published_at IS NULL OR p.published_at > ?)
      AND p.platform IN (${marks})
      ${live ? "AND p.state = 'missed' AND p.remote_id IS NULL" : ''}
    ORDER BY key`, iso(tMs), iso(tMs - WINDOW_MS), iso(tMs), iso(tMs), iso(tMs), ...platforms).map((r) => r.key);
}

/** Everything a publish would change, as one fingerprint: the posts, the attempts and the publish jobs. */
function publishSide(db) {
  const posts = db.all('SELECT id, state, attempts, remote_id, remote_url, published_at, upload_session_json, scheduled_at, last_error FROM posts ORDER BY id');
  const attempts = db.get('SELECT COUNT(*) AS n, COALESCE(MAX(id), 0) AS last FROM publish_attempts');
  const jobs = db.get("SELECT COUNT(*) AS n FROM jobs WHERE type IN ('publish.post', 'publish.verify', 'publish.reconcile')");
  const hash = crypto.createHash('sha256').update(JSON.stringify(posts)).digest('hex');
  return { hash, attempts: attempts.n, lastAttempt: attempts.last, publishJobs: jobs.n };
}

const ledger = (db) => db.all('SELECT offer_key, created_at, used_at FROM catch_up_offers ORDER BY offer_key');
const sameSet = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

/**
 * Runs both passes on the database file `file` (a COPY: it is written). `nowMs` is the faked "now".
 * Returns { results: [{ id, status, text }], misses, offersMade }.
 */
export async function runCatchUpAcceptance({ file, nowMs, log = () => {} }) {
  const results = [];
  const check = (id, ok, text) => { results.push({ id, status: ok ? 'PASS' : 'FAIL', text }); log(`${ok ? 'PASS' : 'FAIL'} ${id}: ${text}`); };
  const info = (id, text) => { results.push({ id, status: 'INFO', text }); log(`INFO ${id}: ${text}`); };

  const networkCalls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => { networkCalls.push(String(url).split('?')[0]); throw new Error('acceptance: the network is stubbed'); };
  let db = openDatabase(file);
  try {
    const settings = getSettings(db);
    const platforms = settings.publishing.platforms ?? [];
    const before = publishSide(db);
    const misses = db.all("SELECT a.id, a.post_id, a.finished_at, p.platform, p.state FROM publish_attempts a JOIN posts p ON p.id = a.post_id WHERE a.outcome = 'missed' AND a.finished_at IS NOT NULL ORDER BY a.finished_at");
    info('a. history', `${misses.length} missed attempt(s) on ${new Set(misses.map((m) => m.post_id)).size} post(s); platforms on: ${platforms.join(', ') || 'none'}`);

    // ---- Pass 1: replay to NOW
    const live = catchUpOffers(db, settings, nowMs).map((o) => o.key);
    const replay = catchUpOffers(db, settings, nowMs, { replay: true }).map((o) => o.key);
    const expectLive = oracle(db, platforms, nowMs, { live: true });
    const expectReplay = oracle(db, platforms, nowMs, { live: false });
    check('b. NOW, live rules', sameSet(live, expectLive), `${live.length} offer(s), the rules say ${expectLive.length}`);
    check('c. NOW, replay rules', sameSet(replay, expectReplay), `${replay.length} offer(s), the rules say ${expectReplay.length}`);
    const settled = misses.filter((m) => db.get("SELECT 1 AS yes FROM posts WHERE id = ? AND (published_at IS NOT NULL OR state = 'published')", m.post_id)
      || db.get("SELECT 1 AS yes FROM publish_attempts WHERE post_id = ? AND outcome = 'published'", m.post_id));
    const wrong = settled.filter((m) => live.some((k) => k.startsWith(`${m.post_id}@`)) || replay.some((k) => k.startsWith(`${m.post_id}@`)));
    check('d. posts already published get 0 offers', wrong.length === 0, `${settled.length} published post(s) with a miss in their history, ${wrong.length} offered`);
    const other = misses.filter((m) => !settled.includes(m));
    info('e. the others', `${other.length} miss(es) on posts not published (${other.map((m) => m.state).join(', ') || 'none'}); offers at NOW: ${live.length}`);

    // ---- Pass 2: stop at each miss time + a little, and + 1 h; restart the app in the middle
    const stops = [...new Set(misses.flatMap((m) => STOPS.map((s) => Date.parse(m.finished_at) + s.ms)))].sort((x, y) => x - y);
    const restartAt = Math.floor(stops.length / 2);
    const seen = new Map(); // key -> created_at at first sight
    let bad = [];
    let restarted = false;
    for (const [i, t] of stops.entries()) {
      if (i === restartAt && stops.length) {
        const keysBefore = ledger(db);
        db.close();
        db = openDatabase(file); // the app starts again
        const keysAfter = ledger(db);
        restarted = true;
        check('f. offers survive a restart', JSON.stringify(keysAfter) === JSON.stringify(keysBefore) && keysBefore.every((r) => r.used_at === null),
          `${keysBefore.length} offer row(s) before and after, none used`);
        const after = publishSide(db);
        check('g. nothing posted by the restart', JSON.stringify(after) === JSON.stringify(before), 'the posts, attempts and publish jobs are as before');
      }
      const got = catchUpOffers(db, settings, t, { replay: true });
      const want = oracle(db, platforms, t, { live: false });
      if (!sameSet(got.map((o) => o.key), want)) bad.push(`${iso(t)}: ${got.length} offered, the rules say ${want.length}`);
      for (const o of got) {
        const first = seen.get(o.key);
        if (first === undefined) seen.set(o.key, db.get('SELECT created_at FROM catch_up_offers WHERE offer_key = ?', o.key)?.created_at ?? null);
        else if (first !== db.get('SELECT created_at FROM catch_up_offers WHERE offer_key = ?', o.key)?.created_at) bad.push(`${o.key}: its first-offered time changed`);
        if (Date.parse(o.expiresAt) <= t) bad.push(`${o.key}: offered after its end`);
      }
    }
    check('h. offers at every stop follow the rules', bad.length === 0, `${stops.length} stop(s) on the faked clock${bad.length ? `; ${bad.slice(0, 4).join('; ')}` : ''}`);
    if (stops.length) check('i. a restart was simulated in the middle', restarted, `after stop ${restartAt + 1} of ${stops.length}`);
    const twice = db.all('SELECT post_id, missed_at, COUNT(*) AS n FROM catch_up_offers GROUP BY post_id, missed_at HAVING COUNT(*) > 1');
    check('j. no second key for one miss', twice.length === 0 && ledger(db).length >= seen.size, `${seen.size} key(s) seen at the stops, ${ledger(db).length} row(s) in the table, ${twice.length} miss(es) with two keys`);
    if (!seen.size) info('k. offer path', 'no miss in this history was open at any stop (each was acted on first): the offer path is checked by the unit tests');

    // ---- Nothing was published, in either pass
    const end = publishSide(db);
    check('l. 0 publishes, 0 new attempts, 0 new publish jobs', JSON.stringify(end) === JSON.stringify(before), `posts fingerprint ${end.hash.slice(0, 12)}, ${end.attempts} attempts, ${end.publishJobs} publish jobs (same as before)`);
    check('m. 0 network calls', networkCalls.length === 0, `${networkCalls.length} call(s) to the network`);
    return { results, misses: misses.length, offersMade: seen.size };
  } finally {
    globalThis.fetch = realFetch;
    try { db.close(); } catch { /* already closed */ }
  }
}
