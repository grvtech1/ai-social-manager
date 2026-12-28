// Which checks a video from his recording gets (src/qc/run.js). It has no script claims and no cited sources, so the
// checks that read only those lists would pass on nothing: they are left out, and "Facts you said" takes the place of
// "Numbers are backed by a claim". It warns, it never stops. One he cut down to a single point has no other point to close
// the video with, so nothing asks for one. A video made from a script keeps its checks.
import { isRecordingOrigin } from '../content/recording-origin.js';
import { factsState } from '../content/said-facts-state.js';
import { currentVersion } from '../content/store.js';
import { parseJson } from '../core/util.js';
import { summarise } from './checks.js';
import { askCheck, ownWordsOf } from './own-words.js';

const OF_CLAIMS = new Set(['claims.sourced', 'claims.attribution', 'claims.prediction', 'claims.rumor', 'claims.quoted', 'claims.dates']);
const OF_SOURCES = new Set(['sources.fresh', 'sources.verified']);

export function factsPageCheck(facts) {
  const base = { id: 'facts.page', group: 'Accuracy', label: 'Dates and numbers you said are on a page' };
  if (!facts.length) return { ...base, status: 'pass', detail: 'Nothing to look up on a page. Years and small counts are not listed.', fix: null };
  if (facts.every((f) => f.state === 'on')) return { ...base, status: 'pass', detail: `Each date and number listed is on a page you checked (${facts.length}).`, fix: null };
  // No list of them here: the block names each one, and a list kept in the report would be old after the next press.
  return { ...base, status: 'warn', detail: 'Some dates or numbers you said are not on a page you checked.', fix: 'On Check, under "Facts you said", paste the link of the page you read.' };
}

// Questions about how a script is written. He said these words as he said them, and the app wrote them down (often a word wrong): a line
// that "sounds unfinished", is "worded" badly or is in another language than Setup says is no fault of this video. What is really wrong
// with his speech has checks of its own: a word cut off (critic.word_ends), speech without words (recording.unheard), a long start (hook.length).
const OF_A_SCRIPT = new Set(['writing.spoken', 'writing.rhythm', 'hook.formula', 'content.language']);

/** Advice, not a stop: a recording has no "ask" point that could be missing. More than one is still a fault. */
const asked = (pkg, c) => (c.id === 'content.cta' && c.status === 'fail' && !pkg.scenes.some((s) => s.role === 'cta') ? askCheck(ownWordsOf(pkg).pkg, { id: c.id, group: c.group, label: c.label }) : c);

export function recordingChecks(db, contentId, pkg, all) {
  if (!isRecordingOrigin(pkg)) return all;
  const checks = all.filter((c) => !OF_A_SCRIPT.has(c.id)).map((c) => asked(pkg, c));
  if (pkg.claims.length) return checks;
  // With a cited source, or news that must be fresh, the source checks have something to read.
  const sourced = pkg.sources.length > 0 || pkg.timeSensitive;
  return checks.flatMap((c) => {
    if (c.id === 'claims.numbers') return [factsPageCheck(factsState(db, contentId, pkg).facts)];
    return OF_CLAIMS.has(c.id) || (!sourced && OF_SOURCES.has(c.id)) || (c.id === 'content.takeaway' && pkg.scenes.length === 1) ? [] : [c];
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
