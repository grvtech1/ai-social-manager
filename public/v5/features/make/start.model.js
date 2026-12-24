// UI3 step 5b: starting a whole video from Make, with an AI voice or with the animated presenter. Pure: the answers of the app's own routes in,
// what the panel shows out. The rules are the older look's (public/v2/features/videos/actions.model.js, public/js/views/studio.js): not while
// the video is approved, posted or being worked on, only at the laptop; the free voice that needs nothing is the one chosen at first.
//   options  = GET /api/content/:id/full-ai { engines, elevenlabsCredits, humanOnly, status, voiceRun }
//   detail   = GET /api/content/:id { item, version, working, keepsFinishedReel }
//   animated = GET /api/presenter/animated/status { configured }
import { START as S } from '../../strings/en.make-start.js';
import { STRINGS, fmt } from '../../strings/en.js';

export const FREE_FIRST = 'kokoro'; // free, needs nothing: he must choose a paid one himself
const PAID = 'elevenlabs';
const ON_KAGGLE = new Set(['voxcpm2', 'indicf5']);
const APPROVED = new Set(['approved', 'scheduled']);
const POSTED = new Set(['uploading', 'published']);
const ANIMATED_STATES = new Set(['scripted', 'review_required']); // src/web/api-animated.js RENDERABLE_STATES
const MOVING = new Set(['running', 'queued']);
const V = S.voice;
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

/** The question before the start: { title, lines, yes }. A paid voice names its credits in the title and on the button, a Kaggle one what goes there. */
export function voiceQuestion(voice, options, detail = null) {
  const left = creditsLeft(options);
  const sent = ON_KAGGLE.has(voice.id) ? [voice.note] : [];
  const lost = detail?.item?.approved_version_id ? [V.okLost] : []; // a post failed: his OK still stands, and a new version takes it back
  const money = voice.paid ? [left === null ? V.leftUnknown : fmt(V.left, { n: count(left) })] : [];
  return Object.freeze({
    title: voice.paid ? fmt(V.askPaid, { n: count(voice.credits) }) : V.ask,
    lines: Object.freeze([...money, ...sent, ...lost, fmt(V.effect, { voice: `${voice.name[0].toLowerCase()}${voice.name.slice(1)}` }), V.plan]),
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
