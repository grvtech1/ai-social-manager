// What "Facts you said" holds for one video: the facts of the words that stay in it, and what each page he checked has.
// One press is one audit row on the video (src/web/api-said-facts.js): { versionId, evidenceId, url, title,
// asked: [fact keys], found: { [fact key]: the page's sentence } }. No version is made, so an approval stays.
import { savedTranscript } from '../media/transcript.js';
import { PACING } from '../scripting/pacing.js';
import { parseJson } from '../core/util.js';
import { keptSentences, saidFacts } from '../research/said-facts.js';

export const PAGE_CHECKED = 'facts.page';
// audit_log has no index beyond its primary key, so the read stays inside the newest rows (as pacing-dismissals.js does)
const CHECKS = 'SELECT details_json FROM audit_log WHERE id > (SELECT MAX(id) FROM audit_log) - ? AND action = ? AND target = ? ORDER BY id';

export function videoFacts(db, pkg) {
  const takes = [...new Set((pkg.takePlan?.lines ?? []).filter((l) => l.status === 'kept' && l.takeId).map((l) => l.takeId))];
  const words = takes.map((id) => [id, savedTranscript(db.get('SELECT * FROM assets WHERE id = ?', id))?.words]);
  return saidFacts(keptSentences(pkg, Object.fromEntries(words)));
}

/**
 * { facts: [{ ...fact, state, quote, page: { url, title } | null }], page: the page read last | null }.
 * state: 'on' (a page he checked has it), 'not' (the last page does not), 'unchecked' (said since then), '' (no page yet).
 */
export function factsState(db, contentId, pkg) {
  const checks = db.all(CHECKS, PACING.auditWindowRows, PAGE_CHECKED, contentId).map((r) => parseJson(r.details_json, {}));
  const last = checks.at(-1);
  const newest = [...checks].reverse();
  const facts = videoFacts(db, pkg).map((fact) => {
    const hit = newest.find((c) => Object.hasOwn(c.found ?? {}, fact.key));
    if (hit) return { ...fact, state: 'on', quote: hit.found[fact.key], page: { url: hit.url, title: hit.title } };
    const state = !last ? '' : last.asked?.includes(fact.key) ? 'not' : 'unchecked';
    return { ...fact, state, quote: '', page: null };
  });
  return { facts, page: last ? { url: last.url, title: last.title } : null };
}
