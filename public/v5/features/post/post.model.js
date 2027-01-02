// App v5 P1A (PR 2): the Post screen's model. Pure and immutable: no DOM, no network.
// The rules are the app's own (public/js/publish-spacing.js: the Facebook 90 s rule and the publish request), imported, never copied.
import { facebookBlock, buildPublishRequest, staleSlotAction } from '../../../js/publish-spacing.js';
import { timeText } from '../../core/clock.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { CHECK_POST } from '../../strings/en.check-post.js';
import { postExtra } from '../../strings/en.post-extra.js';
import { PLAN } from '../../strings/en.post-plan.js';

const P = STRINGS.post;
export const PLATFORM_ORDER = Object.freeze(['instagram', 'youtube', 'facebook']);
const YT_TITLE_MAX = 100; // package-schema.js platforms.youtube.title
// The server's rules (src/publishing/post-check.js ON_PLATFORM): a copy of any version in one of these blocks another.
export const ON_PLATFORM_STATES = Object.freeze(['published', 'uploaded_private', 'uploaded_unlisted', 'scheduled_remote', 'processing_remote', 'needs_reconciliation', 'uploading']);
const UPLOADED_STATES = new Set(['uploaded_private', 'uploaded_unlisted']);
const UNFINISHED_STATES = new Set(['uploading', 'processing_remote', 'needs_reconciliation']);
const OPEN_STATES = new Set(['pending', 'scheduled', ...ON_PLATFORM_STATES]);
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

/** The server's rule (src/content/next-step.js publishablePlatforms): Facebook comes with Instagram. */
export const offeredOf = (targets) => (targets.includes('instagram') && !targets.includes('facebook') ? [...targets, 'facebook'] : targets);

function noteOf(key, pkg) {
  if (key === 'instagram') return pkg?.platforms?.instagram?.isAiGenerated ? P.noteAi : P.noteReel;
  if (key === 'youtube') {
    const title = pkg?.platforms?.youtube?.title;
    return typeof title === 'string' ? fmt(P.noteTitle, { n: [...title].length, max: YT_TITLE_MAX }) : P.noteShort;
  }
  return P.noteFacebook;
}

/** Why this platform cannot take the video now: { reason, fix, block } (reason '' = it can; block = the kind of reason, for a place with room for a few words). */
function blockOf(key, { offered, enabled, accounts, media, posts, held, repeat, repeatOk }) {
  const name = P.platform[key];
  if (!offered.includes(key) || !enabled.includes(key)) return { reason: P.switchedOff, fix: null, block: 'off' };
  const hold = held?.[key] ? { fix: null, ...held[key] } : null; // this post cannot go from here now (post.data.js says why)
  if (hold && hold.block !== 'refused') return hold;
  // unknown is not "not connected": the list could not be read
  if (!accounts) return { reason: CHECK_POST.off.unknown, fix: null, block: 'unknown' };
  if (accounts[key]?.status !== 'connected') return { reason: key === 'facebook' ? P.notConnectedFacebook : fmt(P.notConnected, { name }), fix: null, block: 'account' };
  const mine = posts.filter((p) => p.platform === key);
  if (mine.some((p) => p.state === 'published')) return { reason: fmt(P.alreadyPosted, { name }), fix: null, block: 'posted' };
  if (mine.some((p) => UPLOADED_STATES.has(p.state))) return { reason: fmt(P.alreadyUploaded, { name }), fix: null, block: 'uploaded' };
  if (mine.some((p) => UNFINISHED_STATES.has(p.state))) return { reason: fmt(P.notFinished, { name }), fix: null, block: 'open' };
  if (mine.some((p) => OPEN_STATES.has(p.state))) return { reason: fmt(P.alreadyScheduled, { name }), fix: null, block: 'scheduled' };
  if (key === 'facebook') {
    const fb = facebookBlock({ durationS: Number(media?.durationS), fbReady: Boolean(media?.fbReady), fbNeedsReview: Boolean(media?.fbNeedsReview) });
    if (fb.blocked) return { reason: fb.fix === 'review' ? postExtra.fbCut.row : fb.reason, fix: fb.fix, block: fb.fix }; // the button is on this screen
  }
  if (hold) return hold; // refused as it is: said last, his post offers it again
  if (key === 'youtube' && repeat && !repeatOk) return { reason: fmt(PLAN.repeat[repeat.out && repeat.same === 'title' ? 'titleOut' : repeat.same], { day: repeat.day }), fix: 'repeat', block: 'repeat' };
  return { reason: '', fix: null, block: '' };
}

/**
 * The 3 rows (Instagram, YouTube, Facebook): { key, name, note, canPost, on, reason, fix, block }. A row that cannot post is Off and says why;
 * fix 'make' = the Facebook version can be made here, 'review' = he must watch and confirm it first, 'repeat' = its title or its file is on
 * YouTube already: he says whether it goes out too (repeatOk; the row then carries repeatOk, and the request says so).
 * Input: targets (the video's platforms), enabled (Settings), accounts (GET /api/accounts), media { durationS, fbReady, fbNeedsReview },
 * posts (this version's posts), pkg (the current package, for the notes), repeat ({ same, day, at, out } or null), repeatOk (his yes to that one).
 */
export function platformRows({ targets = [], enabled = [], accounts = null, media = {}, posts = [], pkg = null, held = null, repeat = null, repeatOk = false }) {
  const ctx = { offered: offeredOf(targets), enabled, accounts, media, posts, held, repeat, repeatOk };
  return Object.freeze(PLATFORM_ORDER.map((key) => {
    const { reason, fix, block } = blockOf(key, ctx);
    const canPost = reason === '';
    const again = key === 'youtube' && canPost && Boolean(repeat && repeatOk);
    return Object.freeze({ key, name: P.rowName[key], note: again ? fmt(PLAN.repeat.sure, { day: repeat.day }) : noteOf(key, pkg), canPost, on: canPost, reason, fix, block, ...(again ? { repeatOk: repeat.at } : {}) });
  }));
}

/** What his yes to a repeat is about: this version, and the upload he was told of. */
export const repeatKey = ({ versionId, rowsInput }) => `${versionId} ${rowsInput.repeat?.at}`;

/** New rows with platform `key` switched; a row that cannot post stays Off. */
export const togglePlatform = (rows, key) => Object.freeze(rows.map((r) => (r.key === key && r.canPost ? Object.freeze({ ...r, on: !r.on }) : r)));

/** The blocks that come from a post of this video: its row keeps its buttons, and Where does not offer it. */
export const HELD = Object.freeze(new Set(['byHand', 'limit', 'refused']));

/** The offered time: after a used-up limit while a platform that is on waits for it (data.later), else the usual slot. */
export const slotFor = (data, rows) => (data.later && onKeys(rows).some((k) => data.waits?.[k]) ? data.later : data.slot);

/** Which platforms he turned off: the ones off now that could be on, and an earlier choice about one that cannot post at the moment. */
export const offKeys = (rows, before = []) => Object.freeze(rows.filter((r) => (r.canPost ? !r.on : before.includes(r.key))).map((r) => r.key));

/** Fresh rows (the video was read again) with his own Off choices kept. */
export const keepOff = (rows, off) => Object.freeze(rows.map((r) => (r.on && off.includes(r.key) ? Object.freeze({ ...r, on: false }) : r)));

const localDate = (ms, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
const dayNo = (date) => {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
};

/** { day, time, near } of a slot, or null when unreadable: near = today or tomorrow (a sentence says those without "on"). */
export function whenParts({ date, time } = {}, { now = Date.now(), tz }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date ?? '')) || !/^\d{2}:\d{2}$/.test(String(time ?? ''))) return null;
  const ahead = dayNo(date) - dayNo(localDate(now, tz));
  const [y, m, d] = date.split('-').map(Number);
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const day = ahead === 0 ? P.today : ahead === 1 ? P.tomorrow : ahead > 1 && ahead < 7 ? weekday : `${weekday} ${d} ${MONTHS[m - 1]}`;
  return Object.freeze({ day, time: timeText(time), near: ahead === 0 || ahead === 1 });
}

/** { date, time } -> 'Today 6:00 pm' · 'Tomorrow 9:05 am' · 'Thu 4:30 pm' (within the week) · 'Thu 17 Dec 4:30 pm'; '' when unreadable. */
export function whenLabel(slot, at) {
  const parts = whenParts(slot, at);
  return parts ? `${parts.day} ${parts.time}` : '';
}

/** The platforms this press goes to: On, and able to take the video. */
export const onKeys = (rows) => PLATFORM_ORDER.filter((k) => rows.some((r) => r.key === k && r.on && r.canPost));

// A Trial Reel is named in the done line (and in the sentence beside the button, plan.model.js): he sees what he chose.
const nameOf = (k, trial) => (k === 'instagram' && trial ? postExtra.trialName : P.platform[k]);
const REQUEST_ERRORS = Object.freeze({ slot: P.slotPassed });

/**
 * The one main button: { label (Post now | Schedule; what goes where and when is the sentence beside it, plan.model.js), disabled, reason, mode: 'now' | 'scheduled', body } from the rows that are On and can post,
 * the When choice ('slot' | 'now' | 'pick'), the slot or the picked { date, time }, and the approval this screen saw
 * (sent as expectedApprovalId, so a version changed meanwhile is refused by the server). body is null when the button is off.
 * trial = 'MANUAL' | 'SS_PERFORMANCE' | null (a normal Reel): sent as instagramTrial, and only when Instagram is on.
 * captionDirty = a caption is typed but not saved: posting would send the old words, so the button waits for Save or Cancel.
 */
export function mainAction({ rows, choice = 'slot', slot = null, picked = null, tz, now = Date.now(), approvalId = null, captionDirty = false, noOk = P.noOk, trial = null }) {
  const keys = onKeys(rows);
  const mode = choice === 'now' ? 'now' : 'scheduled';
  const label = mode === 'now' ? P.postNow : P.schedule;
  const off = (reason) => Object.freeze({ label, disabled: true, reason, mode, body: null });
  if (!keys.length) return off(P.turnOnOne);
  if (captionDirty) return off(P.saveCaptionFirst);
  if (!approvalId) return off(noOk);
  const req = buildPublishRequest({ choice, slot, picked, platforms: keys, trial: keys.includes('instagram') ? trial : null, tz, now });
  if (req.error) return off(REQUEST_ERRORS[req.field] ?? req.error);
  const repeat = rows.find((r) => r.repeatOk && keys.includes(r.key));
  const again = repeat ? { youtubeRepeatOk: repeat.repeatOk } : {};
  return Object.freeze({ label, disabled: false, reason: '', mode, body: Object.freeze({ ...req.body, ...again, expectedApprovalId: approvalId }) });
}

/**
 * On a click of the main button, before anything is sent (the app's rule, staleSlotAction): { step: 'send' } while the shown slot is
 * ahead; { step: 'refresh', slot, note } when it has passed and `fresh` (the next free slot now) is ahead: show it, send nothing, he
 * presses again; { step: 'pick', note } when there is no fresh slot. now = ms (passed in, so tests can move the clock).
 */
export function slotOnClick({ choice, slot, fresh, tz, now = Date.now() }) {
  const step = staleSlotAction({ choice, slot, fresh, tz, now });
  if (step === 'send') return { step };
  if (step === 'refresh') return { step, slot: fresh, note: fmt(P.slotMoved, { when: whenLabel(fresh, { now, tz }) }) };
  return { step, note: P.slotPassed };
}

/** What happened, for the green chip: 'Scheduled for Instagram and YouTube · Thu 4:30 pm' / 'Posting now on Instagram and YouTube'. */
export function doneText({ platforms, mode, when = '', trial = null }) {
  const names = LIST.format(PLATFORM_ORDER.filter((k) => platforms.includes(k)).map((k) => nameOf(k, trial)));
  return mode === 'now' ? fmt(P.doneNow, { names }) : fmt(P.doneScheduled, { names, when });
}
