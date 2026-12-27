// Which checks a video from his recording gets (src/qc/run.js). It has no script claims and no cited sources, so the
// checks that read only those lists would pass on nothing: they are left out, and "Facts you said" takes the place of
// "Numbers are backed by a claim". It warns, it never stops. A video made from a script keeps its checks.
import { isRecordingOrigin } from '../content/recording-origin.js';
import { factsState } from '../content/said-facts-state.js';
import { currentVersion } from '../content/store.js';
import { parseJson } from '../core/util.js';
import { summarise } from './checks.js';

const OF_CLAIMS = new Set(['claims.sourced', 'claims.attribution', 'claims.prediction', 'claims.rumor', 'claims.quoted', 'claims.dates']);
const OF_SOURCES = new Set(['sources.fresh', 'sources.verified']);
const SHOWN = 5;

export function factsPageCheck(facts) {
  const base = { id: 'facts.page', group: 'Accuracy', label: 'Dates and numbers you said are on a page' };
  const open = facts.filter((f) => f.state !== 'on').map((f) => f.said);
  if (!facts.length) return { ...base, status: 'pass', detail: 'You say no date and no number in this video.', fix: null };
  if (!open.length) return { ...base, status: 'pass', detail: `Each date and number you say is on a page you checked (${facts.length}).`, fix: null };
  const more = open.length > SHOWN ? ` and ${open.length - SHOWN} more` : '';
  return { ...base, status: 'warn', detail: `Not on a page you checked: ${open.slice(0, SHOWN).join(', ')}${more}.`, fix: 'On Check, under "Facts you said", paste the link of the page you read.' };
}

export function recordingChecks(db, contentId, pkg, checks) {
  if (!isRecordingOrigin(pkg) || pkg.claims.length) return checks;
  // With a cited source, or news that must be fresh, the source checks have something to read.
  const sourced = pkg.sources.length > 0 || pkg.timeSensitive;
  return checks.flatMap((c) => {
    if (c.id === 'claims.numbers') return [factsPageCheck(factsState(db, contentId, pkg).facts)];
    return OF_CLAIMS.has(c.id) || (!sourced && OF_SOURCES.has(c.id)) ? [] : [c];
  });
}

/** After a press: the report he is looking at says what is true now. Only its warning changes; true when it became a pass. */
export function refreshFactsCheck(db, contentId) {
  const version = currentVersion(db, contentId);
  const row = version && db.get('SELECT id, checks_json FROM qc_reports WHERE version_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1', version.id);
  const checks = parseJson(row?.checks_json, []);
  if (checks.find((c) => c.id === 'facts.page')?.status !== 'warn') return false;
  const next = factsPageCheck(factsState(db, contentId, version.package).facts);
  const list = checks.map((c) => (c.id === 'facts.page' ? next : c));
  db.run('UPDATE qc_reports SET checks_json = ?, result = ? WHERE id = ?', JSON.stringify(list), summarise(list), row.id);
  return next.status === 'pass';
}
