// UI3 step 5b: starting a whole video from Make, with an AI voice or with the animated presenter. Pure: the answers of the app's own routes in,
// what the panel shows out. The rules are the older look's (public/v2/features/videos/actions.model.js, public/js/views/studio.js): not while
// the video is approved, posted or being worked on, only at the laptop; the free voice that needs nothing is the one chosen at first.
//   options  = GET /api/content/:id/full-ai { engines, elevenlabsCredits, humanOnly, status, voiceRun }
//   detail   = GET /api/content/:id { item, version, working, keepsFinishedReel }
//   animated = GET /api/presenter/animated/status { configured }
import { START as S } from '../../strings/en.make-start.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { kaggleTime, leftWords } from '../../core/kaggle-words.js';

export const FREE_FIRST = 'kokoro'; // free, needs nothing: he must choose a paid one himself
const PAID = 'elevenlabs';
const ON_KAGGLE = new Set(['voxcpm2', 'indicf5']);
const APPROVED = new Set(['approved', 'scheduled']);
const POSTED = new Set(['uploading', 'published']);
const ANIMATED_STATES = new Set(['scripted', 'review_required']); // src/web/api-animated.js RENDERABLE_STATES
const MOVING = new Set(['running', 'queued']);
const V = S.voice;
const C = S.clips;
const whole = (n) => (Number.isFinite(n) ? Math.round(n) : 0);
const count = (n) => new Intl.NumberFormat('en-IN').format(whole(n));

/** Why no whole video can be started now, or ''. `code` 'approved' gets a link to Check, 'finished' one to Script. `steps` = startSteps() of the open way. */
export function startStop({ detail, canWrite = true, steps = null }) {
  const state = detail?.item?.state ?? '';
  const say = (code, text) => Object.freeze({ code, text });
  if (!canWrite) return say('phone', STRINGS.make.laptop);
  if (!detail?.version) return say('noScript', S.noScript);
  if (POSTED.has(state)) return say('posted', S.posted);
  if (state === 'cancelled') return say('cancelled', S.cancelled);
  if (detail.keepsFinishedReel === true) return say('finished', S.finished);
  if (APPROVED.has(state)) return say('approved', S.approved);
  // `working` is the server's own rule for a start (src/content/working.js): a shot of this screen does not count. While the steps of this
  // panel's video are moving they are shown, with the start held by them; any other work holds a new start.
  if (detail.working === true && steps?.moving !== true) return say('busy', S.busy);
  return say('', '');
}

/**
 * The voices, the ones that can be used first: [{ id, name, note, paid, ready, reason, fix, credits }]. A voice this look has no words for is left out;
 * the paid one is offered only when it is set up (as in the older look), so nothing pushes him to pay.
 */
export function voiceChoices(options) {
  const list = (Array.isArray(options?.engines) ? options.engines : []).filter((e) => Object.hasOwn(V.names, e?.id) && (e.ready === true || e.id !== PAID));
  const one = (e) => {
    const words = V.names[e.id];
    const missing = e.ready === true ? { reason: '', fix: '' } : V.missing[ON_KAGGLE.has(e.id) ? 'kaggle' : 'laptop'];
    return Object.freeze({ id: e.id, name: words.name, paid: e.id === PAID, ready: e.ready === true, ...missing,
      credits: e.id === PAID ? whole(e.estimate?.credits) : 0, note: fmt(words.note, { m: whole(e.estimate?.minutes), n: count(e.estimate?.credits) }) });
  };
  const all = list.map(one).toSorted((a, b) => Number(a.paid) - Number(b.paid));
  return Object.freeze([...all.filter((v) => v.ready), ...all.filter((v) => !v.ready)]);
}

/** The voice in use: his choice while it is ready, else the free one, else the first ready one that is free. Never a paid one by itself. */
export function chosenVoice(voices, picked = '') {
  const ready = voices.filter((v) => v.ready);
  return ready.find((v) => v.id === picked) ?? ready.find((v) => v.id === FREE_FIRST) ?? ready.find((v) => !v.paid) ?? null;
}

const creditsLeft = (options) => (Number.isFinite(options?.elevenlabsCredits?.left) ? options.elevenlabsCredits.left : null);

/** Why this voice cannot be started, or '': a paid one that needs more credits than he has. */
export function voiceStop(voice, options) {
  const left = creditsLeft(options);
  return voice?.paid && left !== null && voice.credits > left ? fmt(V.tooFew, { n: count(voice.credits), left: count(left) }) : '';
}

/**
 * AI clips too, or none: { list: [{ id ('' = none, the first and the one chosen at first), name, note, minutes }], why (no choice, and the reason), lines, left },
 * or null for an answer without them. The minutes are the most this script can take: the picture plan decides which lines get a clip.
 */
export function clipChoices(options) {
  const c = options?.aiClips;
  if (!c) return null;
  const why = c.ready !== true ? C.noSignIn : !(c.lines > 0) ? C.noLine : c.left === 0 ? C.used : '';
  const clips = `${c.lines} ${c.lines === 1 ? 'clip' : 'clips'}`;
  const one = ([id, words]) => Object.freeze({ id, name: words.name, minutes: c.minutes[id], note: `${words.note} ${fmt(C.most, { clips, m: kaggleTime(c.minutes[id]) })}` });
  const models = Object.entries(C.names).filter(([id]) => Number.isFinite(c.minutes?.[id])).map(one);
  return Object.freeze({ list: Object.freeze(why ? [] : [Object.freeze({ id: '', ...C.none, minutes: 0 }), ...models]), why, lines: whole(c.lines), left: c.left ?? null });
}

/** The clips that are asked for with a start: { id, minutes, lines, left }, or null = none (nothing chosen, or a choice that is not there any more). */
export function chosenClips(choices, picked = '') {
  const found = picked ? choices?.list.find((c) => c.id === picked) : null;
  return found ? Object.freeze({ id: found.id, minutes: found.minutes, lines: choices.lines, left: choices.left }) : null;
}

/** The question before the start: { title, lines, yes }. A paid voice names its credits in the title and on the button, a Kaggle one what goes there, AI clips their minutes. */
export function voiceQuestion(voice, options, detail = null, clips = null) {
  const left = creditsLeft(options);
  const sent = ON_KAGGLE.has(voice.id) ? [voice.note] : [];
  const lost = detail?.item?.approved_version_id ? [V.okLost] : []; // a post failed: his OK still stands, and a new version takes it back
  const withClips = clips ? [fmt(C.ask, { n: clips.lines, m: kaggleTime(clips.minutes), left: leftWords(clips.left) }), C.askStart] : [];
  const money = voice.paid ? [left === null ? V.leftUnknown : fmt(V.left, { n: count(left) })] : [];
  return Object.freeze({
    title: voice.paid ? fmt(V.askPaid, { n: count(voice.credits) }) : V.ask,
    lines: Object.freeze([...money, ...sent, ...lost, fmt(V.effect, { voice: `${voice.name[0].toLowerCase()}${voice.name.slice(1)}` }), V.plan, ...withClips]),
    yes: voice.paid ? V.yesPaid : V.yes,
  });
}

/** Why the animated video cannot be made, or ''. hasVoice = the video has a voice (the Make answer). */
export function animatedStop({ animated, detail, hasVoice }) {
  const A = S.animated;
  if (animated?.configured !== true) return A.notSetUp;
  if (detail?.version?.package?.presenter?.mode !== 'animated') return A.notPlanned;
  if (!hasVoice) return A.noVoice;
  return ANIMATED_STATES.has(detail?.item?.state) ? '' : S.busy;
}

/** The steps of an AI voice video that was started: { rows: [{ id, name, state, word }], moving, note: '' | 'plan' | 'failed' | 'review', run (a voice that can be stopped) }, or null. */
export function startSteps(options) {
  const status = options?.status;
  if (status?.started !== true || !Array.isArray(status.steps)) return null;
  const rows = status.steps.filter((s) => Object.hasOwn(S.steps.names, s?.id) && s.status !== 'skipped')
    .map((s) => Object.freeze({ id: s.id, name: S.steps.names[s.id], state: s.status, word: S.steps.state[s.status] ?? S.steps.state.pending }));
  const at = (id, state) => rows.some((r) => r.id === id && r.state === state);
  const note = rows.some((r) => r.state === 'failed') ? 'failed' : at('storyboard', 'needs-review') ? 'plan' : at('review', 'needs-review') ? 'review' : '';
  return Object.freeze({ rows: Object.freeze(rows), moving: rows.some((r) => MOVING.has(r.state)), note, run: options.voiceRun?.cancellable === true ? options.voiceRun.id : null });
}

const STOPPED = new Set(['failed', 'cancelled']);
const NO_SHOT = /no eligible illustrative shot/; // src/content/approval-step.js: AI clips are asked for, and no picture of the plan can be one
// What the app itself writes when it knows why a run stopped (src/cloud/voice-runs.js, ai-clips.js, kaggle.js); any other error is 'other', never a guess.
const CAUSES = Object.freeze([
  ['quota', /nearly used this week's free GPU/],
  ['signIn', /No saved Kaggle token belongs to|No Kaggle (?:API )?token is saved|token is not active|Kaggle refused the request/],
  ['busy', /no free Kaggle GPU found|Kaggle did not start the run within/],
  ['slow', /Kaggle took longer than/],
]);
const causeOf = (error) => CAUSES.find(([, words]) => words.test(String(error ?? '')))?.[0] ?? 'other';

/** The step that holds a started video, or null: the first one that stopped, while nothing moves and no video is made. */
function heldStep(options) {
  const steps = startSteps(options);
  if (!steps || steps.moving || steps.rows.some((r) => r.id === 'render' && r.state === 'done')) return null;
  const held = steps.rows.find((r) => STOPPED.has(r.state));
  if (held) return options.status.steps.find((s) => s.id === held.id);
  return options.status.steps.find((s) => s.id === 'ai_clips' && s.status === 'needs-review' && NO_SHOT.test(String(s.error ?? ''))) ?? null;
}

/** Why it stopped: { code, words } (words = how many the voice could not say). */
function whyOf(step, run) {
  const words = step.id === 'voice' && Array.isArray(run?.needsWords) ? run.needsWords.length : 0;
  if (words > 0) return { code: 'words', words };
  if (step.status === 'cancelled') return { code: 'you', words };
  if (step.status === 'needs-review') return { code: 'noShot', words };
  return { code: causeOf(step.id === 'voice' ? run?.error ?? step.error : step.error), words };
}

/** The one way on and what it means for the video: [go, words]. */
function wayOn(step, code, options, okBack) {
  const M = S.stopped.means;
  if (code === 'words' || code === 'noShot') return [code === 'words' ? 'words' : 'again', M[code]];
  if (step.id === 'storyboard') return ['plan', M.storyboard];
  if (step.id === 'render') return ['check', M.render];
  if (okBack) return ['plan', step.id === 'ai_clips' ? M.okBackClips : M.okBack];
  const laptop = voiceChoices(options).some((v) => v.ready && !v.paid && !ON_KAGGLE.has(v.id));
  if (code === 'signIn') return ['again', laptop ? M.laptopSignIn : M.signIn];
  return ['again', laptop && ['quota', 'busy', 'slow'].includes(code) ? M.laptop : M.again];
}

/**
 * What stopped a started video, in our words: { step, code, title, why, means, go, log }, or null. go = the one way on: 'words' (the list on this
 * page), 'again' (this panel's own start), 'plan', 'check'. log = the app does not know why, so the list of jobs is named.
 */
export function stopOf(options, detail = null) {
  const step = heldStep(options);
  if (!step) return null;
  const okBack = detail?.version?.package?.storyboard?.waiting?.failed === true; // his OK on the plan waited for this run, and was taken back
  if (step.id === 'ai_clips' && STOPPED.has(step.status) && !okBack) return null; // clips he asked for by hand: the plan waits for his OK, nothing stopped
  const { code, words } = whyOf(step, options.voiceRun);
  const [go, means] = wayOn(step, code, options, okBack);
  return Object.freeze({ step: step.id, code, title: S.stopped.title[step.id], why: fmt(S.stopped.why[code === 'words' && words === 1 ? 'word' : code], { n: words }), means, go, log: code === 'other' });
}
