// UI3, Script screen: "Earlier versions", the rules. Pure. In: the video page (GET /api/content/:id), of which only what this screen needs is
// kept (videoOf). Out: the pile (who changed what and when), one old script beside the script now, and the question before it comes back.
import { withoutFileNames } from '../../core/file-names.js';
import { fmt } from '../../strings/en.js';
import { OLD as O } from '../../strings/en.script-tries.js';
import { againstLines } from './diff.model.js';

const NOTE_MAX = 160;
const text = (v) => (typeof v === 'string' ? v : '');
const list = (v) => (Array.isArray(v) ? v : []);
const short = (v, max) => (v.length > max ? `${v.slice(0, max - 1).trimEnd()}…` : v);

/** Who made a version (content_versions.created_by): 'you', 'ai' (a model wrote it) or 'app' (a step the app does by itself). */
export const whoMade = (by) => (['owner', 'user', 'manual'].includes(by) ? 'you' : /^ai(?:-scene)?:/.test(text(by)) ? 'ai' : 'app');

// The notes the app writes with a version, in his words. The first that fits wins. "AI ...: A ..." = a script he picked out of a compare, as the
// app noted it until December 2026.
const NOTES = Object.freeze([
  [/^Script drafted/, () => O.what.first],
  [/^Regenerated: (.+)$/s, (m) => fmt(O.what.asked, { ask: short(m[1].trim(), NOTE_MAX) })],
  [/^One line changed by hand/, () => O.what.line],
  [/^Scene (\d+) rewritten/, (m) => fmt(O.what.lineAi, { n: m[1] })],
  [/^(?:AI \S+: [A-C] |Picked script [A-C])/, () => O.what.picked],
  [/^Editor draft applied/, () => O.what.edit],
  [/^Edited in the studio/, () => O.what.studio],
  [/^Restored version (\d+)/, (m) => fmt(O.what.back, { n: m[1] })],
  [/^Hook changed to option (\d+)/, (m) => fmt(O.what.hook, { n: m[1] })],
  [/^App picked hook (\d+)/, (m) => fmt(O.what.hookApp, { n: m[1] })],
  [/^Storyboard approved/, () => O.what.picturesOk],
  [/^Storyboard/, () => O.what.pictures],
  [/^Takes planned/, () => O.what.takes],
  [/^Selected preserved narration/, () => O.what.voice],
  [/^Full AI video started/, () => O.what.aiVideo],
]);

/** What changed, in one line. A note this list does not know is shown as it was written, unless it names a file. */
export function whatChanged(note) {
  const kept = text(note).trim();
  if (!kept) return O.what.other;
  for (const [pattern, say] of NOTES) {
    const found = kept.match(pattern);
    if (found) return say(found);
  }
  return withoutFileNames(kept) === kept ? short(kept, NOTE_MAX) : O.what.other;
}

/** '26 Dec, 9:14 pm'; with the year when it is not this one. '' for a time that cannot be read. */
export function whenText(iso, { timeZone, now = new Date() } = {}) {
  const at = new Date(iso ?? '');
  if (Number.isNaN(at.getTime())) return '';
  const part = (opts, date = at) => new Intl.DateTimeFormat('en-GB', { timeZone, ...opts }).format(date);
  const year = part({ year: 'numeric' }) === part({ year: 'numeric' }, now) ? '' : ` ${part({ year: 'numeric' })}`;
  return `${part({ day: 'numeric', month: 'short' })}${year}, ${part({ hour: 'numeric', minute: '2-digit', hour12: true }).toLowerCase()}`;
}

/** The first script of a video changed nothing: without a note of its own it is just that. */
const whatOf = (v) => {
  const what = whatChanged(v.change_note);
  return v.version_no === 1 && what === O.what.other ? O.what.start : what;
};

const rowOf = (v, decisions) => Object.freeze({
  id: v.id,
  no: v.version_no,
  by: whoMade(v.created_by),
  what: whatOf(v),
  at: text(v.created_at),
  hadOk: decisions.some((a) => a.version_id === v.id && a.decision === 'approved'),
  refused: decisions.some((a) => a.version_id === v.id && a.decision === 'rejected'),
});

/** What this screen keeps of the video page, or null when it could not be read. ownClips: the lines that show his own picture or clip. */
export function videoOf(detail) {
  const item = detail?.item;
  if (!item) return null;
  const decisions = list(detail.approvals);
  return Object.freeze({
    state: text(item.state),
    working: detail.working === true,
    finished: detail.finishedVideo === true || detail.keepsFinishedReel === true,
    ownClips: Object.freeze(list(detail.version?.package?.scenes).filter((s) => s?.visual?.type === 'media').map((s) => s.id)),
    versions: Object.freeze(list(detail.versions).filter((v) => typeof v?.id === 'string' && Number.isInteger(v.version_no))
      .sort((a, b) => b.version_no - a.version_no).map((v) => rowOf(v, decisions))),
  });
}

/** The pile: { now, older } (newest first), or null when there is no older version to show. */
export function pileOf(state) {
  const versions = state.video?.versions ?? [];
  const now = versions.find((v) => v.id === state.versionId) ?? null;
  const older = versions.filter((v) => v.id !== state.versionId);
  return now && older.length ? Object.freeze({ now, older }) : null;
}

/** ui.old with nothing open. step 'warn' = the question is asked; asked = what it said ({ versionId, approval }); script = the old one he looks at. */
export const OLD_QUIET = Object.freeze({ open: false, all: false, id: null, script: null, step: 'look', asked: null, busy: '', error: '', toEdit: false, message: '' });

export const rowById = (state, id) => state.video?.versions.find((v) => v.id === id) ?? null;

/** One old version as the server gives it, cleaned: { id, lines }. */
export const oldScript = (answer) => Object.freeze({
  id: text(answer?.id),
  lines: Object.freeze(list(answer?.package?.scenes).map((s) => text(s?.narration)).filter(Boolean)),
});

/** That old script beside the script now: { lines: [{ kind, parts }], gone (lines of now it does not have), same (no word differs) }. */
export function besideNow(old, state) {
  const now = state.lines.map((l) => l.narration);
  const lines = againstLines(old.lines, now);
  const gone = againstLines(now, old.lines).filter((l) => l.kind === 'new').length;
  return Object.freeze({ lines, gone, same: gone === 0 && lines.every((l) => l.kind === 'same') });
}

/** Why an old version cannot come back to this video at all (it can still be read), or ''. The server refuses the same states. */
export const shutReason = (state) => O.shut[state.video?.state] ?? '';

/** The question before a version comes back. Always asked: it makes a new version, and takes the OK and a waiting post with it. */
export function backQuestion(state, row) {
  const C = O.confirm;
  return Object.freeze({
    title: fmt(C.title, { n: row.no }),
    why: `${fmt(C.why, { when: whenText(row.at) })}${state.approval.approved ? C.approved : ''}${state.approval.scheduled ? C.scheduled : ''}`,
    yes: C.yes,
    no: C.no,
  });
}

/** Whether what the question said is no longer true: another version is in use, or there is an OK or a post it did not name. */
export const questionIsOld = (asked, state) => asked.versionId !== state.versionId
  || (state.approval.approved && !asked.approval.approved) || (state.approval.scheduled && !asked.approval.scheduled);

/** What the screen says after POST editor/restore. answer null: its reply was lost, but the version is back. asked = what the question named; the finished file is read from the video after it. */
export function backResult(answer, { no, asked, state }) {
  const next = !answer ? '' : state.video?.finished ? O.file : answer.waitingFor ? fmt(O.held, { what: answer.waitingFor }) : answer.rejoining || answer.voiceJoin ? O.sound : O.preview;
  return `${fmt(O.done, { n: no })}${next}${asked.approval.approved ? O.okBack : ''}${asked.approval.scheduled ? O.postStopped : ''}`;
}
