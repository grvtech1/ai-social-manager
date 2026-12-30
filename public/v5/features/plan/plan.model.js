// UI3 step 11 (B1): the picture plan screen's state from the storyboard answer. Pure: no page, no network. `planOf(answer)` gives
// the state, the button, what is allowed, the scenes (with seconds and flags in words), the check of scene 1 and the ask before
// approving; `planError` and `approveOutcome` say what a failed read and an approve answer mean. The words are en.plan.js.
import { fmt } from '../../strings/en.js';
import { costWords } from '../../core/kaggle-words.js';
import { PLAN } from '../../strings/en.plan.js';

// ready: the plan waits for his OK; changed: it was approved, then a scene or the words changed; look: a page not looked at yet.
export const STATES = Object.freeze(['none', 'making', 'failed', 'ready', 'changed', 'look', 'approved', 'working', 'locked', 'finished']);
const OPEN = new Set(['ready', 'changed', 'look']);
const WRITES = new Set(['none', 'failed', 'ready', 'changed', 'look', 'working']); // states where his next step is a write: a phone only reads

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const text = (value) => (typeof value === 'string' ? value.trim() : '');
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const dayText = (at) => (Number.isNaN(Date.parse(at)) ? '' : DAY.format(new Date(at)));

/** m:ss of a number of seconds. */
export function clock(seconds) {
  const t = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}
const timeText = (seconds, approx) => (approx ? `about ${clock(seconds)}` : clock(seconds));

/** The kind of a point in words; a point with no picture chosen shows the script's own card when there is no presenter, else his face. */
function kindWords(kind, presenter) {
  if (kind === 'face') return presenter === 'none' ? PLAN.kind.card : PLAN.kind.face;
  return PLAN.kind[kind] ?? PLAN.kind.other;
}

function sceneOf(point, presenter, faceTop) {
  const approx = point.approx !== false;
  return Object.freeze({
    n: point.n, id: point.sceneId, role: point.role ?? null, motion: point.motion ?? null, line: text(point.narration), kind: point.kind, kindText: kindWords(point.kind, presenter),
    by: point.storyboard?.by ?? null, byText: PLAN.by[point.storyboard?.by] ?? null, why: text(point.storyboard?.why),
    words: Object.freeze((Array.isArray(point.onScreen) ? point.onScreen : []).map(text).filter(Boolean)),
    // Half screen: who is on top. '' = the picture or the presenter has the whole frame.
    split: point.show === 'half' && presenter !== 'none' ? (faceTop ? 'faceTop' : 'clipTop') : '',
    cardWords: Object.freeze((Array.isArray(point.cardWords) ? point.cardWords : []).map(text).filter(Boolean)),
    show: point.show, showText: PLAN.show[point.show] ?? PLAN.show.face,
    start: point.start, startText: clock(point.start), seconds: point.seconds, approx, secondsText: timeText(point.seconds, approx),
    flags: Object.freeze((point.flags ?? []).map((f) => Object.freeze({ id: f.id, text: PLAN.flag[f.id] ?? PLAN.flag.other }))),
    recordingId: point.recordingId ?? null,
    page: point.page ? Object.freeze({ assetId: point.page.assetId, name: point.page.name, url: point.page.url, looked: Boolean(point.page.privacyChecked), marks: point.page.marks ?? [], stamps: point.page.stamps ?? [], typing: point.page.typing ?? null, click: point.page.click ?? null, spec: point.page.spec ?? null }) : null,
  });
}

/** The honest check of scene 1: each check as OK or Look (with the fix), the notes, and the line that says it is advice only. */
function firstOf(answer, scenes) {
  const o = answer.plan?.opening;
  const s = scenes[0];
  if (!o || !s) return null;
  return Object.freeze({
    sceneId: o.sceneId, from: s.startText, to: clock(s.start + s.seconds),
    checks: Object.freeze(o.checks.map((c) => Object.freeze({ id: c.id, label: PLAN.first.check[c.id] ?? PLAN.first.check.other, ok: c.status === 'pass', status: c.status === 'pass' ? PLAN.first.ok : PLAN.first.look, fix: c.status === 'pass' ? null : PLAN.first.fix[c.id] ?? PLAN.first.fix.other }))),
    notes: Object.freeze(o.notes.map((n) => PLAN.first.note[n.id]).filter(Boolean)),
    advice: PLAN.first.advice,
  });
}

/** The line above the button: what approving starts (it always names Kaggle when something goes there). */
export function startLine(after) {
  if (!after) return '';
  const voice = after.voice ? (after.voice.leavesPc ? PLAN.start.voiceKaggle : PLAN.start.voiceHere) : '';
  return [voice, clipsLine(after)].filter(Boolean).join(' ');
}

function clipsLine(after) {
  const again = after.aiClips?.again ? PLAN.start.again : '';
  const cost = Number.isFinite(after.aiClips?.minutes) ? ` ${costWords(after.aiClips)}` : '';
  if (after.aiClips) return after.aiClips.count === 0 ? PLAN.start.noClips : `${after.aiClips.count === 1 ? PLAN.start.aiClip : fmt(PLAN.start.aiClips, { n: after.aiClips.count })}${again}${cost}`;
  if (after.waitsFor) return fmt(PLAN.start.waits, { what: after.waitsFor });
  if (after.withoutClips > 0) return fmt(PLAN.start.withoutClips, { missing: count(after.withoutClips, 'point', 'points') });
  return after.voice ? '' : PLAN.start.renders;
}

function stateOf(answer, scenes) {
  const { video = {}, job, storyboard: sb, plan } = answer;
  if (video.finished) return 'finished';
  if (['queued', 'running'].includes(job?.status)) return 'making';
  if (!sb) return job?.status === 'failed' ? 'failed' : 'none';
  if (plan?.approved) return 'approved';
  if (video.locked) return 'locked';
  if (video.working) return 'working';
  if (scenes.some((s) => s.page && !s.page.looked)) return 'look';
  return plan?.outdated ? 'changed' : 'ready';
}

/** { label, on, why, go }: the one main button. `go: 'make'` = the button opens Make. Off buttons say why. */
function buttonOf(state, readOnly, note, blocked, working) {
  if (readOnly && WRITES.has(state)) return Object.freeze({ label: PLAN.button.phone, on: false, why: PLAN.note.phone, go: null });
  const off = (label, why) => Object.freeze({ label, on: false, why, go: null });
  const make = (label, why) => (working ? off(label, note) : Object.freeze({ label, on: true, why, go: null }));
  switch (state) {
    case 'none': return make(PLAN.button.none, '');
    case 'making': return off(PLAN.button.making, PLAN.note.making);
    case 'failed': return make(PLAN.button.failed, note);
    case 'approved': return Object.freeze({ label: PLAN.button.approved, on: true, why: '', go: 'make' });
    case 'look': return off(PLAN.button.look, PLAN.note.look);
    case 'working': return off(PLAN.button.approve, note);
    case 'locked': case 'finished': return off(PLAN.button.approve, note);
    default: return blocked ? off(PLAN.button.approve, blocked) : Object.freeze({ label: PLAN.button.approve, on: true, why: '', go: null });
  }
}

/** "2", "2 and 4", "1, 2 and 4". */
export const listOf = (numbers) => (numbers.length > 1 ? `${numbers.slice(0, -1).join(', ')} and ${numbers.at(-1)}` : String(numbers[0] ?? ''));

/** "Scene 3 changed. Look again.": what is no longer as he approved it, as far as the laptop remembers. */
export function changedWords(changed) {
  const { scenes = [], removed = 0, moved = false } = changed ?? {};
  const list = listOf(scenes);
  const parts = [
    scenes.length ? fmt(scenes.length === 1 ? PLAN.changedScene : PLAN.changedScenes, { n: list }) : '',
    removed ? PLAN.changedOut : '',
    moved ? PLAN.changedOrder : '',
  ].filter(Boolean);
  return parts.length ? `${parts.join(' ')} ${PLAN.lookAgain}` : PLAN.note.changed;
}

const sentence = (words) => (words && !/[.!?]$/.test(words) ? `${words}.` : words);

/** What is said about the state, above the scenes. `video.reason`: the laptop's own words on why the video stopped or waits. */
function noteOf(state, answer, summary) {
  const video = answer.video ?? {};
  const reason = sentence(text(video.reason));
  if (state === 'locked') return fmt(PLAN.note.locked, { state: video.locked });
  if (state === 'failed') return text(answer.job?.error) || PLAN.note.failed;
  if (state === 'working' || (video.working && (state === 'none'))) return text(answer.plan?.blocked) || PLAN.note.working;
  if (state === 'approved') return [PLAN.note.approved, reason || (video.working ? PLAN.note.running : '')].filter(Boolean).join(' ');
  if (answer.plan?.failed && (state === 'ready' || state === 'changed')) return PLAN.note.runFailed[answer.plan.failed] ?? PLAN.note.changed;
  if (state === 'changed') return [changedWords(answer.plan?.changed), reason].filter(Boolean).join(' ');
  if (state === 'ready' && reason) return reason;
  return PLAN.note[state] ?? summary;
}

/** A new plan that could not be made, said over the plan he still has. */
function warnOf({ job, storyboard: sb }) {
  if (!sb || job?.status !== 'failed' || !(Date.parse(job.at) > Date.parse(sb.madeAt))) return '';
  const why = text(job.error).replace(/\.$/, '');
  return why ? fmt(PLAN.again.failedWhy, { why }) : PLAN.again.failed;
}

/** The line about the last press, kept only while the plan stays in the state and version it was said about. */
export const keptSaid = (said, before, after) => (!before || (before.state === after.state && before.versionId === after.versionId) ? said : null);

/** Typed words belong to the card they were typed over (`#card`): when that card changes, or the scene goes, they go too. */
export const liveDrafts = (drafts, model) => Object.fromEntries(Object.entries(drafts ?? {}).filter(([id, draft]) => {
  const scene = model.scenes.find((s) => s.id === id);
  return Boolean(draft && scene) && draft['#card'] === JSON.stringify(scene.motion ?? null);
}));

/**
 * Everything the screen needs from the storyboard answer: { state, versionId, readOnly, note, summary, scenes, first, button, start,
 * ask (the question before approving, or null), tools: { on, why }, pagesToLook }.
 */
export function planOf(answer) {
  const presenter = answer.splitOrder?.presenter ?? 'none';
  const scenes = Object.freeze((answer.points ?? []).map((p) => sceneOf(p, presenter, answer.splitOrder?.now === 'faceTop')));
  const state = stateOf(answer, scenes);
  const readOnly = answer.canWrite === false;
  const toLook = scenes.filter((s) => s.flags.length).length;
  const look = toLook === 0 ? PLAN.summary.toLook.none : toLook === 1 ? PLAN.summary.toLook.one : fmt(PLAN.summary.toLook.many, { n: toLook });
  const summary = scenes.length ? fmt(PLAN.summary.ready, { count: count(scenes.length, PLAN.scene, PLAN.scenes), time: timeText(answer.plan?.totalSeconds, answer.plan?.approx !== false), look }) : '';
  const note = noteOf(state, answer, summary);
  const button = buttonOf(state, readOnly, note, text(answer.plan?.blocked), Boolean(answer.video?.working));
  const start = startLine(answer.plan?.afterApprove);
  // A scene can change while the plan waits and after his OK (that takes the OK back); never while the video is being made.
  const video = answer.video ?? {};
  const notAi = video.aiVoice === false;
  const toolsOn = (OPEN.has(state) || state === 'approved') && !readOnly && !video.working && !video.locked && !notAi;
  return Object.freeze({
    approvedOn: state === 'approved' ? dayText(answer.storyboard?.approvedAt) : '',
    state, versionId: answer.versionId ?? null, asks: answer.asks ?? null, readOnly, note, warn: warnOf(answer), summary: state === 'none' ? '' : summary, scenes,
    first: state === 'none' ? null : firstOf(answer, scenes), button, start,
    ask: button.on && !button.go && OPEN.has(state) ? askOf(start) : null,
    tools: Object.freeze({ on: toolsOn, why: toolsOn ? '' : notAi ? PLAN.tools.notAi : readOnly ? PLAN.note.phone : PLAN.tools.off }),
    presenter,
    recordings: Object.freeze((answer.recordings ?? []).map((r) => Object.freeze({ assetId: r.assetId, name: text(r.name) }))),
    lineTools: answer.lineTools ? Object.freeze({ again: answer.lineTools.again }) : null,
    ownPicks: scenes.filter((s) => s.by === 'owner').length,
    ownScenes: Object.freeze(scenes.filter((s) => s.by === 'owner').map((s) => s.n)),
    pagesToLook: Object.freeze(scenes.filter((s) => s.page && !s.page.looked).map((s) => Object.freeze({ n: s.n, ...s.page }))),
  });
}

/** The question before approving: the safe answer first. */
export function askOf(start) {
  return Object.freeze({ title: PLAN.ask.title, lines: Object.freeze([start, PLAN.ask.later].filter(Boolean)), no: PLAN.ask.no, yes: PLAN.ask.yes });
}

/** What a failed read means: 409 (no script, locked) is a stop with the server's words; anything else can be tried again. */
export function planError(err) {
  return Object.freeze({ state: err?.status === 409 ? 'blocked' : 'error', message: text(err?.message) || PLAN.error.generic, fix: text(err?.hint) || PLAN.error.fix });
}

/** What the answer of approve means: { tone: 'ok' | 'wait' | 'attention', text, go }. A 409 (an older version) is `outdated`. */
export function approveOutcome(answer) {
  const a = answer ?? {};
  const make = (tone, words, go = null) => Object.freeze({ tone, text: words, go });
  if (a.error && a.tookBack) return make('attention', fmt(PLAN.done.notStarted, { why: text(a.error).replace(/\.$/, '') }));
  if (a.queued === 'content.render' && a.withoutClips > 0) return make('ok', fmt(PLAN.done.madeWithout, { missing: count(a.withoutClips, 'point', 'points') }), 'make');
  if (a.queued === 'content.render') return make('ok', PLAN.done.made, 'make');
  if (a.queued === 'voice.run') return make('ok', PLAN.done.voice, 'make');
  if (a.queued === 'aiclips.dispatch') return make('ok', PLAN.done.clips, 'make');
  if (a.waitingFor === PLAN.clipsWait) return make('wait', PLAN.done.clipsBusy, 'make');
  if (a.waitingFor === 'visuals') return make('attention', PLAN.done.visuals);
  if (a.waitingFor) return make('wait', fmt(PLAN.done.waits, { what: a.waitingFor }), 'make');
  if (a.already) return make('ok', PLAN.done.already, 'make');
  return make('ok', PLAN.done.plain, 'make');
}

/** What a refused approve means: an older plan = it changed while he looked (read it again, never send it again by itself); else the server's words. */
export function approveError(err) {
  const changed = err?.code === 'plan_outdated'; // every other refusal is told in the laptop's own words
  return Object.freeze({ tone: 'attention', text: changed ? PLAN.outdated : [text(err?.message) || PLAN.error.generic, text(err?.hint)].filter(Boolean).join(' '), reload: changed });
}
