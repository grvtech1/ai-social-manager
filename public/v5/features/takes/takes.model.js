// The Takes screen (#/takes/<id>), pure: one strip for each take, the order, the work running, and whether the choice of
// takes is old. It says only what the app knows: the server's answers (takes, words, jobs, the video).
import { fmt } from '../../strings/en.js';
import { TAKES } from '../../strings/en.takes.js';
import { clockText, isWhole, namedText, partsOf, partsUnder, wordsOf } from './marks.model.js';
import { pointNumbers } from './point-numbers.model.js';
import { activeJobs, failedLines, hearingOf, whereText, workLine } from './work.model.js';

const FRAMES = 6;
const WHEN = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
const MISSED_FROM = 1.5; // seconds of speech with no words that are worth saying

/** The parts the choice uses: [{ takeId, start, end, n }], n = the number of the script line (point) it is in. */
function usedOf({ plan, lines: scenes }) {
  if (!plan) return { parts: [] };
  const lines = plan.engine === 'lines' && Array.isArray(plan.lines);
  const source = lines ? plan.lines : plan.points ?? [];
  const number = pointNumbers(scenes, source);
  const rows = source.map((row) => ({ takeId: row.takeId, start: row.start, end: row.end, n: number(row), kept: !lines || row.status === 'kept' }));
  return { parts: rows.filter((r) => r.kept && r.takeId) };
}

/** What plays of the takes: each piece without its cut-outs (a choice made point by point: the used parts). */
function playsOf(plan, used) {
  if (!plan?.pieces?.length) return used.parts;
  return plan.pieces.flatMap((piece) => {
    const cuts = [...(piece.cutouts ?? [])].sort((a, b) => a.start - b.start);
    let from = piece.start;
    const spans = cuts.map((c) => { const span = { takeId: piece.takeId, start: from, end: c.start }; from = Math.max(from, c.end); return span; });
    return [...spans, { takeId: piece.takeId, start: from, end: piece.end }].filter((s) => s.end > s.start);
  });
}

function soundOf(take) {
  if (!take.measured) return '';
  const missed = take.transcript && take.unheard?.seconds >= MISSED_FROM ? fmt(TAKES.soundMissed, { n: Math.round(take.unheard.seconds) }) : '';
  return [take.clipped ? TAKES.soundLoud : '', missed].filter(Boolean).join(' ') || TAKES.soundFine;
}

/** Why a take could not be read: the transcribe job names it, or the whole job failed. */
function problemOf(answer, take) {
  const job = answer.jobs?.transcribe;
  const named = (job?.result?.notKept ?? []).find((line) => line.startsWith(`${take.name}: `));
  if (named) return named.slice(take.name.length + 2);
  return job?.status === 'failed' ? job.error ?? TAKES.generic : '';
}

function stateOf(answer, active, take) {
  const job = hearingOf(active, take);
  if (job) return job.status === 'running' ? { state: 'hearing', stateText: TAKES.hearing, why: '' } : { state: 'queued', stateText: TAKES.queued, why: '' };
  const why = problemOf(answer, take);
  if (!take.transcript) return why ? { state: 'failed', stateText: TAKES.failed, why } : { state: 'unheard', stateText: TAKES.unheard, why: '' };
  // An older transcript stays when hearing it again fails; a name two takes share says nothing about which.
  const own = why && answer.jobs?.transcribe?.status !== 'failed' && answer.takes.filter((t) => t.name === take.name).length === 1;
  return { state: 'ready', stateText: TAKES.ready, why: own ? fmt(TAKES.keptOld, { why }) : '' };
}

function stripOf({ answer, words, active, used }, take, n) {
  const found = words?.takes?.find((w) => w.id === take.id) ?? null;
  const raw = found?.words ?? [];
  const exclude = take.exclude ?? [];
  const out = exclude.some((r) => isWhole(r, take.seconds));
  const usedParts = used.parts.filter((p) => p.takeId === take.id);
  const numbers = [...new Set(usedParts.map((p) => p.n))];
  const named = numbers.length ? namedText(numbers) : '';
  const inPlan = Boolean(answer.plan) && JSON.stringify(answer.plan).includes(`"${take.id}"`);
  const busy = active.length > 0;
  const hearable = !take.transcript || Boolean(answer.kaggle || answer.offlineSpeech);
  const label = fmt(TAKES.take, { n });
  return Object.freeze({
    id: take.id, n, label, name: take.name, createdAt: take.createdAt,
    added: fmt(TAKES.added, { when: WHEN.format(new Date(take.createdAt)) }),
    seconds: take.seconds, length: take.seconds > 0 ? clockText(take.seconds) : '',
    frames: take.measured && take.seconds > 0 ? Array.from({ length: FRAMES }, (_, i) => (((i + 0.5) * take.seconds) / FRAMES).toFixed(2)) : [],
    ...stateOf(answer, active, take),
    sound: soundOf(take),
    saysText: take.transcript && found?.says && !answer.firstEdit ? fmt(words.lines === 1 ? TAKES.saysOne : TAKES.says, { n: found.says.length, m: words.lines }) : '',
    used: numbers.length ? Object.freeze({ numbers, parts: usedParts, what: named, text: fmt(TAKES.usedFor, { what: named }) }) : null,
    out,
    outText: out ? (named ? fmt(TAKES.outUsed, { what: named }) : TAKES.outNot) : '',
    hasWords: Boolean(take.transcript),
    words: wordsOf(raw, exclude, take.seconds),
    wordsMissing: Boolean(take.transcript) && !raw.length,
    parts: partsOf(raw, exclude, take.seconds),
    exclude,
    canHear: !busy && !out && hearable,
    hearWhy: out ? TAKES.hearOut : hearable ? '' : TAKES.hearNo,
    where: whereText(answer),
    canRemove: !busy && !inPlan,
    keptWhy: inPlan ? [TAKES.kept, out ? '' : TAKES.keptLeave].filter(Boolean).join(' ') : '',
    url: take.url, proxyUrl: take.proxyUrl ?? null,
  });
}

/** The one to look at first: could not be read, else used for most, else the newest. */
function firstOf(strips) {
  const failed = strips.filter((s) => s.state === 'failed').at(-1);
  if (failed) return failed;
  const most = strips.reduce((best, s) => ((s.used?.numbers.length ?? 0) > (best?.used?.numbers.length ?? 0) ? s : best), null);
  return most ?? strips.at(-1);
}

const rangesKey = (ranges) => JSON.stringify((ranges ?? []).map((r) => [r.from, r.to]).sort((a, b) => a[0] - b[0] || a[1] - b[1]));

/** What he left out differs from what it was when he first touched it after this choice (put back again: it does not). A take without words has no say in it. */
const changedSince = (changed, plan, takes) => changed?.planAt === plan.madeAt
  && takes.some((t) => t.transcript && changed.excludes[t.id] && rangesKey(t.exclude) !== rangesKey(changed.excludes[t.id]));

/**
 * Why the choice of takes is old, or null; nothing is asked of him while work runs. `changed`: { planAt, excludes: { take id:
 * ranges } } as they were before his first change on this screen after that choice.
 */
function choiceOf({ answer, words, active, used, changed }) {
  const { plan, takes } = answer;
  if (active.length) return null;
  // Words but no choice (the automatic run was stopped, or takes were added by hand): the way to choose. A recording gets its first edit first.
  if (!plan) return !answer.firstEdit && takes.some((t) => t.transcript) ? Object.freeze({ text: TAKES.notChosen, first: true }) : null;
  const after = (at) => Boolean(at) && at > plan.madeAt;
  // A mark is on the file's clock, a plan on the transcript's (an older transcript's runs a little behind).
  const plays = playsOf(plan, used);
  const leftOut = takes.some((t) => {
    const shift = words?.takes?.find((w) => w.id === t.id)?.shift ?? 0;
    const own = plays.filter((p) => p.takeId === t.id);
    return (t.exclude ?? []).some((r) => partsUnder(own, { from: r.from - shift, to: r.to - shift }).length);
  });
  const newer = takes.some((t) => after(t.createdAt) && t.transcript && !(t.exclude ?? []).some((r) => isWhole(r, t.seconds)));
  // Only a take he uses: one that was heard again without a word, or that he left out, changes nothing in the choice.
  const heard = takes.some((t) => t.transcript && after(t.heardAt) && !(t.exclude ?? []).some((r) => isWhole(r, t.seconds)));
  const text = (leftOut && TAKES.oldPart) || (newer && TAKES.oldNew) || (heard && TAKES.oldHeard) || (changedSince(changed, plan, takes) && TAKES.oldChanged);
  // stuck: it still uses a left out part. Line by line, the video can be offered too (its join reads what is left out);
  // a choice made point by point is joined as it stands, so never then.
  return text ? Object.freeze({ text, stuck: Boolean(leftOut) && plan.engine === 'lines' }) : null;
}

/** id: the video; answer: GET .../takes; words: GET .../takes/words (or null); jobs: GET /api/jobs; video: { approved, finished }. */
export function takesModel({ id = null, answer, words, jobs, video, changed, keepFirst = null }) {
  const active = activeJobs(answer, jobs, id);
  const used = usedOf(answer);
  const recorded = [...answer.takes].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const strips = recorded.map((take, i) => stripOf({ answer, words, active, used }, take, i + 1));
  // The one put on top when the screen opened stays there: nothing moves under his hand.
  const first = strips.length ? strips.find((s) => s.id === keepFirst) ?? firstOf(strips) : null;
  const finished = Boolean(video?.finished);
  const choice = finished ? null : choiceOf({ answer, words, active, used, changed });
  const { plan, joined } = answer;
  // A stuck choice can still be put in: the join reads what is left out (story-plan.js planStoryJoin).
  const waits = Boolean(plan) && !finished && (!choice || choice.stuck) && !active.length && !(joined && joined.madeAt >= plan.madeAt);
  const lost = waits ? new Set((plan.lines ?? []).filter((l) => l.status === 'missing' && !l.decision).map((l) => l.sceneId ?? l.id)).size : 0;
  return Object.freeze({
    strips: Object.freeze(first ? [first, ...strips.filter((s) => s !== first)] : []),
    first: first?.id ?? null,
    planAt: plan?.madeAt ?? null,
    toHear: answer.toHear ?? null, // the takes without words that this page shows: sent with the same press
    asks: answer.asks ?? null, // the takes as this page shows them, as the server marked them: sent with it too
    reader: answer.reader, // who the page says reads the words: sent with a press that starts the hearing
    busy: active.length > 0,
    work: workLine(answer, active),
    failed: failedLines(answer, active),
    choice,
    firstEdit: Boolean(answer.firstEdit) && strips.length > 0 && !active.length,
    notInVideo: waits && !lost,
    missing: lost ? (lost === 1 ? TAKES.missingOne : fmt(TAKES.missing, { n: lost })) : '',
    approved: Boolean(video?.approved),
    // Choosing again keeps his pace, pauses and word cuts in the video, not these (takes-job.js planLines).
    editsDropped: Boolean(plan?.lineChoices?.length || plan?.takeExcludes?.length),
    older: answer.total > answer.maxTakes ? fmt(TAKES.older, { total: answer.total, max: answer.maxTakes }) : '',
    unheardCount: strips.filter((s) => !s.hasWords).length,
  });
}
