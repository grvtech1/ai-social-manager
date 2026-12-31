// App v5 (UI3 Settings slice C3): what the Operations cards DO, with no DOM in it (so the rules run under node --test).
//   - Opening the group only READS (jobs, health, costs, cloud accounts, data and logs, the state of the app). Try again and Look again only read.
//   - A change is a PLAN made from the list the app last reported. It opens a confirm first (the page starts focus on Cancel); nothing is sent until it is
//     confirmed. The second, explicit step of a restore from an unknown copy exists only after the app asked for it.
//   - ONE change at a time: a second press while one runs does nothing (so a double click sends one request). After EVERY change the state is read again;
//     what the card then says comes from that reading, never from what was pressed. A failure never says "nothing changed" unless it is the app's own refusal.
//   - A phone is offered no change: no request is built, nothing is sent. The app refuses them for a phone anyway (src/web/phone.js).
//   - Nothing resumes, retries or undoes by itself. "Try again" and "Look again" read; they never send a change again. What looks again by itself only reads:
//     the job of a routine he just started (for some seconds), and the list of jobs while work goes on (quiet(), asked for by the page).
// Every message comes from a code or from the state read back; the app's own words never come through as they are.
import { operations as S } from '../../strings/en.operations.js';
import { opsStop } from '../../strings/en.ops-stop.js';
import { opsRoutines } from '../../strings/en.ops-routines.js';
import { planOf, partOfKind, kindOf, followWords, phaseLower, stagedOutcome, testOutcome, risoMadeOutcome, risoActivatedOutcome, missWords, PART_IDS } from './ops.model.js';
import { jobIdOf } from './ops.read.model.js';
import { didStop, stopOutcome } from './ops.stop.model.js';
import { linksOutcome } from './ops.routines.model.js';
import { filmsOutcome } from './ops.films.model.js';
import { clip, fill, isObject } from './ops.text.model.js';
import { readOpsState, readJobList, readJob, readHealthState, readCostState, readCloudState, readDataState, readRisoState, readFilmsState, sendChange } from './ops.api.js';
import { readScriptsState, readWeekState } from './ops.routines.api.js';

const READERS = new Map([['scripts', readScriptsState], ['week', readWeekState], ['jobs', readJobList], ['health', readHealthState], ['costs', readCostState], ['cloud', readCloudState], ['data', readDataState], ['ops', readOpsState], ['riso', readRisoState], ['films', readFilmsState]]);
const USABLE = new Map([['scripts', Boolean], ['week', Boolean], ['jobs', Boolean], ['health', (d) => Boolean(d?.doctor)], ['costs', Boolean], ['cloud', (d) => Boolean(d?.cloud)], ['data', (d) => Boolean(d?.flows || d?.logs)], ['ops', Boolean], ['riso', Boolean], ['films', Boolean]]);
const SOURCE_OF = new Map([['scripts', 'scripts'], ['week', 'week'], ['jobs', 'jobs'], ['health', 'health'], ['costs', 'costs'], ['cloud', 'cloud'], ['data', 'data'], ['backups', 'ops'], ['vault', 'ops'], ['system', 'ops'], ['cleanup', 'jobs'], ['run', 'jobs'], ['links', 'week'], ['riso', 'riso'], ['takes', 'riso']]);
const FOLLOWED = new Set(['backups', 'cleanup', 'scripts', 'week']); // the cards that start a job and then read that job's phase
const ROUTINES = new Set(['scripts', 'week']); // the cards with a routine: whether it is going already is read from the list of jobs
const LOOKS = Object.freeze([500, 800, 1200, 2000, 3000, 4000]); // how long to wait before each look at a routine he started: about 12 seconds in all, then the card says it is still going
const OPEN_PHASES = new Set(['queued', 'running', 'paused', 'unknown']);
const RETRY_KINDS = new Set(['offline', 'other', 'unread']);
const RESTORES = new Set(['backup-restore', 'vault-restore', 'vault-trust']);
const idle = Object.freeze({ status: 'idle', data: null, kind: null, reading: false });

const note = (tone, kind, text) => Object.freeze({ tone, kind, text, retry: tone === 'error' && RETRY_KINDS.has(kind), reload: tone === 'error' && kind === 'stale' });
const wordsOf = (plan) => Object.freeze({ title: plan.title, scope: plan.scope, effect: plan.effect, confirmLabel: plan.confirmLabel, cancelLabel: plan.cancelLabel, danger: plan.danger });
const sameWords = (a, b) => a.title === b.title && a.scope === b.scope && a.effect === b.effect && a.confirmLabel === b.confirmLabel && a.danger === b.danger;
const withKey = (obj, key, value) => Object.freeze({ ...obj, [key]: value });
const without = (obj, key) => Object.freeze(Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key)));

/**
 * createOperationsController({ request, phone, onPhone, timeZone }): request(method, path, body) is the Settings screen's own request function; phone()
 * says whether this page is limited to a phone's rights; onPhone() is called when the app says "laptop only" (the page then limits itself too);
 * wait(ms) is the pause between two looks at a routine that was started; now() is the clock.
 */
export function createOperationsController({ request, phone = () => false, onPhone = () => {}, timeZone, now = () => Date.now(), wait = (ms) => new Promise((done) => { setTimeout(done, ms); }) } = {}) {
  let state = Object.freeze({
    src: Object.freeze(Object.fromEntries([...READERS.keys()].map((id) => [id, idle]))),
    busy: null, confirm: null, notes: Object.freeze({}), follow: Object.freeze({}), log: null, trustFor: null, conn: null,
    stopped: Object.freeze([]), // the runs he stopped here: their job stays on the list until the app has tidied up, and gets no second Stop
    links: null, // what the app said about the links he read in last
    at: Object.freeze({}), // which thing of a card the last press was about (a job, a timed job): its question and its answer stand there
    readAt: null, // when the list of jobs was read last
  });
  let alive = true;
  const reads = new Map(); // the newest read of a source wins: an older, slower answer is dropped
  const listeners = new Set();

  const set = (patch) => {
    if (!alive) return;
    state = Object.freeze({ ...state, ...patch });
    for (const fn of [...listeners]) fn(state);
  };
  const setSrc = (id, patch) => set({ src: withKey(state.src, id, Object.freeze({ ...state.src[id], ...patch })) });
  const setNote = (part, message) => set({ notes: message ? withKey(state.notes, part, message) : without(state.notes, part) });
  const turn = (key) => { reads.set(key, (reads.get(key) ?? 0) + 1); return reads.get(key); };
  const data = () => Object.freeze({ scripts: state.src.scripts.data, week: state.src.week.data, jobs: state.src.jobs.data, backups: state.src.ops.data?.backups ?? null, vault: state.src.ops.data?.vault ?? null, cloud: state.src.cloud.data?.cloud ?? null, riso: state.src.riso.data, films: state.src.films.data });
  const planFor = (kind, target) => planOf(kind, target, data(), { phone: phone(), timeZone, trustFor: state.trustFor });

  /**
   * A confirm that no longer fits what the app reports (the job moved on, the backup is gone, the list cannot be read) is closed; so is one whose words are
   * no longer what its plan says now (what is confirmed is what was read).
   */
  function fitConfirm() {
    const c = state.confirm;
    if (!c) return;
    const plan = planFor(c.kind, c.target);
    if (!plan) set({ confirm: null, notes: withKey(state.notes, c.part, note('info', 'gone', S.said.notNow)) });
    else if (!sameWords(wordsOf(plan), c.words)) set({ confirm: null, trustFor: null, notes: withKey(state.notes, c.part, note('info', 'gone', S.said.changedElsewhere)) });
  }

  /** What a failed read leaves: nothing old, except that the Riso card stays (it says it could not be read) when its switch was on. */
  const afterFailure = (id) => (id === 'riso' && state.src.riso.data?.enabled === true ? Object.freeze({ enabled: true, engine: null }) : null);

  /** Reads one source. Resolves true when it was read, false when it failed or was overtaken. */
  async function readSource(id) {
    const mine = turn(id);
    setSrc(id, { status: state.src[id].data ? 'ready' : 'loading', reading: true });
    try {
      const got = await READERS.get(id)(request);
      if (mine !== reads.get(id)) return false;
      if (!USABLE.get(id)(got)) { setSrc(id, { status: 'failed', data: afterFailure(id), kind: 'unread', reading: false }); fitConfirm(); return false; }
      setSrc(id, { status: 'ready', data: got, kind: null, reading: false });
      if (id === 'jobs') set({ readAt: now() });
      fitConfirm();
      return true;
    } catch (err) {
      if (mine !== reads.get(id)) return false;
      const kind = kindOf(err);
      setSrc(id, { status: 'failed', data: afterFailure(id), kind: kind === 'stale' ? 'stale' : 'other', reading: false });
      if (kind === 'laptop') onPhone(); // the app says this is a phone's page: read-only from now on, like after a refused change
      fitConfirm();
      return false;
    }
  }

  /** Reads the job a backup or a clean-up started, to say its phase truthfully. */
  async function readFollow(part, id) {
    const jobId = jobIdOf(id);
    if (!jobId) return null;
    const mine = turn(`follow:${part}`);
    let follow = Object.freeze({ id: jobId, phase: 'unknown', result: null, problem: '' });
    try {
      const job = await readJob(request, jobId);
      if (job) follow = Object.freeze({ id: jobId, phase: job.phase, result: job.result, problem: job.problem });
    } catch (err) {
      // the phase stays "not known"
    }
    if (mine === reads.get(`follow:${part}`)) set({ follow: withKey(state.follow, part, follow) });
    return follow;
  }

  /** Reads the job of a routine that was just started until it has ended, or until the looks are used up. Null when the app did not say which job it is. */
  async function followToEnd(part, id) {
    let follow = null;
    for (const pause of LOOKS) {
      await wait(pause);
      follow = alive ? await readFollow(part, id) : null;
      if (!follow || !OPEN_PHASES.has(follow.phase)) break;
    }
    return follow;
  }

  const sourceOfPart = (part) => SOURCE_OF.get(part) ?? null;
  const reading = (part) => { const id = sourceOfPart(part); return Boolean(id && state.src[id].reading); };

  // ---------- reads ----------
  async function show() {
    if (!alive || state.busy) return;
    await Promise.all([...READERS.keys()].filter((id) => id !== 'films').map((id) => readSource(id)));
    await readSource('films'); // looks at every film on the disk, and the app does one thing at a time: the rest of the page first
  }

  /** Reads one source without a word about it: no "reading", and an answer that does not come leaves what stands. */
  async function readQuietly(id) {
    if (state.src[id].reading || state.src[id].status !== 'ready') return;
    const mine = turn(id);
    try {
      const got = await READERS.get(id)(request);
      if (mine !== reads.get(id) || !USABLE.get(id)(got)) return;
      setSrc(id, { data: got });
      if (id === 'jobs') set({ readAt: now() });
    } catch {
      // the next look tries again; until then "Updated ..." says how old the page is
    }
  }

  const openFollows = () => Object.entries(state.follow).filter(([, f]) => OPEN_PHASES.has(f.phase));
  let looking = false;
  /** While work goes on: how is it now? What he started and has ended is read to its end, with the card it belongs to. Never while a question is open. */
  async function quiet() {
    if (!alive || looking || state.busy || state.confirm) return;
    looking = true;
    try {
      await readQuietly('jobs');
      for (const [part, { id }] of openFollows()) {
        const follow = await readFollow(part, id);
        if (follow && !OPEN_PHASES.has(follow.phase)) await readQuietly(sourceOfPart(part));
      }
    } finally { looking = false; }
  }

  /** Try again: reads only, never sends a change again. */
  async function refresh(part) {
    if (!alive || state.busy || !PART_IDS.includes(part)) return;
    setNote(part, null);
    const id = sourceOfPart(part);
    const jobs = [];
    if (id) jobs.push(readSource(id));
    if (part === 'cleanup') jobs.push(readSource('films'));
    if (ROUTINES.has(part)) jobs.push(readSource('jobs'));
    if (FOLLOWED.has(part) && state.follow[part]) jobs.push(readFollow(part, state.follow[part].id));
    await Promise.all(jobs);
  }

  async function openLog(id) {
    const row = state.src.jobs.data?.rows.find((r) => r.id !== null && r.id === id);
    if (!alive || !row) return;
    const mine = turn('log');
    set({ log: Object.freeze({ id: row.id, type: row.type, status: 'loading', events: null }) });
    let next = Object.freeze({ id: row.id, type: row.type, status: 'failed', events: null });
    try {
      const job = await readJob(request, row.id);
      if (job) next = Object.freeze({ id: row.id, type: row.type, status: 'ready', events: job.events });
    } catch (err) {
      // the log could not be read: it says so
    }
    if (mine === reads.get('log')) set({ log: next });
  }
  function closeLog() { turn('log'); if (state.log) set({ log: null }); }

  // ---------- changes ----------
  /** The note for a change that failed: from the code only. A prepared restore may exist even when the answer was lost. */
  function failureNote(plan, failure) {
    const kind = failure === 'untrusted' ? 'refused' : failure;
    if (plan.kind === 'job-stop' && kind === 'refused') return note('info', 'gone', opsStop.runs[plan.run].refused ?? opsStop.nothingLeft);
    if (RESTORES.has(plan.kind) && (kind === 'offline' || kind === 'other')) return note('error', kind, plan.kind === 'backup-restore' ? S.backups.restoreMaybe : S.vault.restoreMaybe);
    return note('error', kind, S.errors[kind] ?? S.errors.other);
  }

  const phaseOf = (rows, id) => rows?.find((r) => r.id === id)?.phase ?? null;

  /** What the card says after a change that went through, from the state read back and the app's answer. */
  async function successNote(plan, answer) {
    const D = data();
    switch (plan.kind) {
      case 'job-run': {
        const phase = phaseOf(D.jobs?.rows, jobIdOf(answer?.id));
        return phase ? note('ok', 'job-run', fill(S.jobs.said.started, { phase: phaseLower(phase) })) : note('info', 'job-run', S.jobs.said.startedUnlisted);
      }
      case 'job-retry': {
        const phase = phaseOf(D.jobs?.rows, plan.target);
        return phase ? note('ok', 'job-retry', fill(S.jobs.said.retried, { phase: phaseLower(phase) })) : note('info', 'gone', S.said.gone);
      }
      case 'job-cancel': {
        const phase = phaseOf(D.jobs?.rows, plan.target);
        if (!phase) return note('info', 'gone', S.said.gone);
        return phase === 'cancelled' ? note('ok', 'job-cancel', S.jobs.said.cancelled) : note('info', 'job-cancel', fill(S.jobs.said.notCancelled, { phase: phaseLower(phase) }));
      }
      case 'job-stop': {
        if (didStop(plan.run, answer)) set({ stopped: Object.freeze([...state.stopped, plan.runId]) });
        return withTone(stopOutcome(plan.run, answer), plan.kind);
      }
      case 'scripts-write': case 'week-make': {
        const follow = await followToEnd(plan.part, answer?.id);
        for (const id of [plan.part, 'jobs']) await readSource(id);
        return follow ? null : note('info', plan.kind, opsRoutines.startedUnknown); // what came of it is read from its job (ops.routines.view.js)
      }
      case 'links-read': {
        const links = linksOutcome(answer, plan.lines);
        set({ links });
        return links ? null : note('info', plan.kind, opsRoutines.week.links.unclear);
      }
      case 'backup-now': case 'prune': {
        const follow = await readFollow(plan.part, answer?.id);
        return follow && follow.phase !== 'unknown' ? null : note('info', plan.kind, (plan.part === 'cleanup' ? S.cleanup : S.backups.said).startedUnknown); // how it goes is read from its job (followWords)
      }
      case 'backup-verify': return withTone(testOutcome(answer, S.backups.said, 'assets'), plan.kind);
      case 'backup-restore': return withTone(stagedOutcome(answer, S.backups.said), plan.kind);
      case 'backup-delete': return D.backups?.rows.some((r) => r.name === plan.target) ? note('info', plan.kind, S.backups.said.notDeleted) : note('ok', plan.kind, S.backups.said.deleted);
      case 'vault-verify': return withTone(testOutcome(answer, S.vault.said, 'uploads'), plan.kind);
      case 'vault-restore': case 'vault-trust': return withTone(stagedOutcome(answer, S.vault.said), plan.kind);
      case 'films-delete': return withTone(filmsOutcome(answer, plan.request.body.what), plan.kind);
      case 'riso-update': return withTone(risoMadeOutcome(answer, D.riso?.engine), plan.kind);
      case 'riso-activate': return withTone(risoActivatedOutcome(plan.sha, D.riso?.engine), plan.kind);
      case 'riso-free-takes': return D.riso?.takes?.count === 0 ? note('ok', plan.kind, S.riso.said.takesDeleted) : note('info', plan.kind, S.riso.said.takesLeft);
      case 'cloud-check': return checkedNote(answer);
      case 'cloud-roles': return sameRoles(D.cloud?.chosen, plan.picked) ? note('ok', plan.kind, S.cloud.said.saved) : note('info', plan.kind, S.cloud.said.savedDifferent);
      case 'cloud-conn': {
        const user = clip(answer?.username, 60);
        set({ conn: user ? fill(S.cloud.connOk, { user }) : S.cloud.connUnknown });
        return note(user ? 'ok' : 'info', plan.kind, user ? fill(S.cloud.connOk, { user }) : S.cloud.connUnknown);
      }
      default: return null;
    }
  }

  async function act(plan) {
    set({ busy: Object.freeze({ part: plan.part, kind: plan.kind }), confirm: null, notes: without(state.notes, plan.part) });
    let answer = null;
    let failure = null;
    try {
      answer = await sendChange(request, plan.request);
    } catch (err) {
      failure = kindOf(err);
    }
    if (!alive) return;
    if (failure === 'untrusted' && plan.kind === 'vault-restore') {
      // the app says this copy is not its own: ask once more, explicitly, before anything is sent with trustUnknown
      const second = planOf('vault-trust', plan.target, data(), { phone: phone(), timeZone, trustFor: plan.target });
      set({ busy: null, trustFor: plan.target, confirm: second?.allowed ? Object.freeze({ kind: 'vault-trust', target: plan.target, part: 'vault', words: wordsOf(second) }) : null });
      return;
    }
    if (failure === 'laptop') onPhone();
    let allRead = true;
    for (const id of plan.reread) allRead = (await readSource(id)) && allRead; // one read at a time
    let message;
    if (failure) message = failureNote(plan, failure);
    else if (!allRead) message = note('error', 'unread', S.errors.unread);
    else message = await successNote(plan, answer);
    if (!alive) return;
    const said = message && plan.place ? Object.freeze({ ...message, place: plan.place }) : message; // a plan may say its answer somewhere else on its card
    set({ busy: null, trustFor: plan.kind === 'vault-trust' || plan.kind === 'vault-restore' ? null : state.trustFor, notes: said ? withKey(state.notes, plan.part, said) : without(state.notes, plan.part) });
  }

  return Object.freeze({
    state: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    show,
    refresh,
    quiet,
    /** True while something may still change by itself: a job runs or waits, or one that was started here has not ended. */
    going: () => Boolean(state.src.jobs.data?.rows.some((r) => OPEN_PHASES.has(r.phase))) || openFollows().length > 0,
    openLog,
    closeLog,
    /**
     * A button asked for a change: a confirm opens (a phone, or an action the app's list does not allow, opens nothing and sends nothing). A routine is read
     * again first, so that the numbers of its question are those of now and not of when the page was opened.
     */
    async ask(kind, target) {
      const part = partOfKind(kind);
      if (!alive || state.busy || !part || kind === 'vault-trust' || reading(part)) return; // the step after "not made by this app" is never asked for by a press
      set({ at: withKey(state.at, part, typeof target === 'string' ? target : null) });
      if (ROUTINES.has(part)) {
        await Promise.all([readSource(part), readSource('jobs')]);
        if (!alive || state.busy) return;
      }
      const plan = planFor(kind, target);
      if (!plan) {
        const words = missWords(kind, target);
        set({ notes: withKey(state.notes, part, note('info', 'gone', words)) });
        if (words === S.said.notNow) readSource(sourceOfPart(part) ?? 'jobs'); // a mistyped pack name needs no reading
        return;
      }
      if (!plan.allowed) { set({ confirm: null, notes: withKey(state.notes, part, note('error', 'laptop', S.errors.laptop)) }); return; }
      set({ confirm: Object.freeze({ kind, target, part, words: wordsOf(plan) }), notes: without(state.notes, part), trustFor: null });
    },
    cancelConfirm() { if (alive && state.confirm && !state.busy) set({ confirm: null, trustFor: null }); },
    /** The confirm was confirmed. The plan is made again from what the app reports now and the phone rule of now; a routine's numbers are read again for it. */
    async confirmYes() {
      if (!alive || state.busy || !state.confirm) return;
      const c = state.confirm;
      if (ROUTINES.has(c.part)) {
        await Promise.all([readSource(c.part), readSource('jobs')]); // reading closes a question whose numbers are no longer those (fitConfirm)
        if (!alive || state.busy || state.confirm !== c) return;
      }
      const plan = planFor(c.kind, c.target);
      if (!plan) { set({ confirm: null, notes: withKey(state.notes, c.part, note('info', 'gone', S.said.notNow)) }); return; }
      if (!plan.allowed) { set({ confirm: null, notes: withKey(state.notes, c.part, note('error', 'laptop', S.errors.laptop)) }); return; }
      if (!sameWords(wordsOf(plan), c.words)) { set({ confirm: null, trustFor: null, notes: withKey(state.notes, c.part, note('info', 'gone', S.said.changedElsewhere)) }); return; }
      await act(plan);
    },
    /** Moving to another group closes a question that is open (nothing is sent). */
    wipe() { if (alive && state.confirm && !state.busy) set({ confirm: null, trustFor: null }); },
    destroy() { alive = false; listeners.clear(); },
  });
}

const withTone = (outcome, kind) => note(outcome.tone, kind, outcome.text);

function checkedNote(answer) {
  const list = Array.isArray(answer?.checked) ? answer.checked.filter(isObject) : null;
  if (!list) return note('info', 'cloud-check', S.cloud.said.checkedUnknown);
  const named = list.filter((a) => typeof a.owner === 'string' && a.owner).length;
  return note(named === list.length ? 'ok' : 'info', 'cloud-check', fill(S.cloud.said.checked, { named, problem: list.length - named }));
}

const sameRoles = (chosen, picked) => Boolean(chosen && picked && Object.keys(picked).every((role) => chosen[role] === picked[role]));
