// UI3, "Use my own file" on one line: the rules, without a DOM. Which files may go on a line, what they may be called, and
// what is sent. Two ways in: a video on a line that draws its own card or plays a clip goes in by POST /clips (the server
// names it, and labels an AI clip itself); a picture, or a new file on a line that already shows his media, goes in through
// the script (PUT /package), which holds the name, what happens when it is longer, and where it starts and ends.
import { dayText } from '../files/files.model.js';
import { fmt } from '../../strings/en.js';
import { OWN_FILE as O } from '../../strings/en.make-files.js';
import { mediaPath } from './make.data.js';

export const NAMES = Object.freeze(['Real screen recording', 'Real screenshot', 'Illustration', 'AI-generated illustration']);
const [RECORDING, SCREENSHOT, DRAWN, AI] = NAMES;
export const FITS = Object.freeze(['speed', 'extend', 'trim']);
const VIDEO = Object.freeze({ screen_recording: 'recording', stock_video: 'stock', ai_video: 'ai' });
const PICTURE = new Set(['screenshot', 'image', 'generated_image']);
const REAL = new Set(['screen_recording', 'screenshot']); // a plain picture may be a drawing: not on a demo line
const MAX_SECONDS = 3600;
const ID = /^[\w-]{1,80}$/;

const list = (v) => (Array.isArray(v) ? v : []);
const text = (v) => (typeof v === 'string' ? v : '');

/** A file the app made with AI, by its kind or by where it says it came from: it is only ever called AI-generated. */
const madeByAi = (a) => a.kind === 'ai_video' || a.kind === 'generated_image' || a.origin === 'generated' || a.origin === 'google-cloud';

/** The files of this video (and the shared ones) that are a picture or a clip, from GET /api/assets?content_id=. */
export const filesOf = (assets) => Object.freeze(list(assets)
  .filter((a) => a && ID.test(text(a.id)) && (Object.hasOwn(VIDEO, a.kind) || PICTURE.has(a.kind)))
  .map((a) => Object.freeze({
    id: a.id, kind: a.kind, name: text(a.original_name) || a.id, url: mediaPath(a.url), video: Object.hasOwn(VIDEO, a.kind),
    ai: madeByAi(a), checked: Boolean(a.privacy_checked), day: dayText(a.created_at),
  })));

/** What the line shows now, from GET .../presenter scenes[]; null when the video has no such scene. */
export function sceneOf(presenter, lineId) {
  const scenes = list(presenter?.scenes);
  const index = scenes.findIndex((s) => s?.id === lineId);
  if (index < 0) return null;
  const s = scenes[index];
  return Object.freeze({ id: lineId, index, role: text(s.role), clip: text(s.clip) || 'visual', media: s.visualType === 'media' });
}

export const playsText = (scene) => O.what[scene?.media ? 'media' : scene?.clip] ?? O.what.visual;

/** Why some files are left out for this line: a demo line shows real things only, the first line takes no AI or stock. */
export const limitOf = (scene) => (scene?.role === 'demo' ? O.onlyReal : scene?.index === 0 ? O.opening : '');

export function filesFor(files, scene) {
  if (!scene) return Object.freeze([]);
  if (scene.role === 'demo') return Object.freeze(files.filter((f) => REAL.has(f.kind) && !f.ai));
  if (scene.index === 0) return Object.freeze(files.filter((f) => !f.ai && f.kind !== 'stock_video'));
  return files;
}

/** 'clips' = POST /clips (a video on a line that does not show his media); 'package' = through the script. */
export const routeOf = (scene, file) => (!scene.media && file.video ? 'clips' : 'package');

/** The names he may give the file. None for the /clips way: the server names those itself. */
export function namesFor(scene, file) {
  if (routeOf(scene, file) === 'clips') return Object.freeze([]);
  if (file.ai) return Object.freeze([AI]);
  if (file.kind === 'stock_video') return Object.freeze([DRAWN]);
  const real = file.kind === 'screen_recording' ? RECORDING : SCREENSHOT;
  if (scene.role === 'demo' || file.kind === 'screenshot') return Object.freeze([real]);
  return Object.freeze([real, DRAWN, AI]);
}

/** The name already chosen for him: only when the kind of the file says it plainly. A plain picture: he says. */
export const firstName = (scene, file) => {
  const names = namesFor(scene, file);
  if (names.length === 1) return names[0];
  return file.kind === 'screen_recording' ? RECORDING : '';
};

export const fitShown = (scene, file) => routeOf(scene, file) === 'package' && file.kind === 'screen_recording';

export function lengthSentences(scene, file) {
  if (!file.video) return Object.freeze([O.shorter.picture]);
  const longer = fitShown(scene, file) ? [] : [O.longer[file.kind]];
  return Object.freeze([...longer, O.shorter[file.kind]]);
}

/** '' -> null (not set); a number from 0 to an hour; anything else NaN. A comma reads as a point. */
export function secondsOf(value) {
  const t = text(value).trim().replace(',', '.');
  if (t === '') return null;
  const n = /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
  return n >= 0 && n <= MAX_SECONDS ? n : NaN;
}

const round = (n) => Math.round(n * 10) / 10;

/** The first thing that stops the send, or ''. `duration` = the player's own length of the video, or null when it is not known. */
export function problemOf({ scene, file, name, start, end }, duration = null) {
  if (!file) return O.problems.file;
  if (namesFor(scene, file).length && !namesFor(scene, file).includes(name)) return O.problems.name;
  if (!file.video) return '';
  const from = secondsOf(start);
  const to = secondsOf(end);
  if (Number.isNaN(from)) return O.problems.start;
  if (Number.isNaN(to)) return O.problems.end;
  const known = Number.isFinite(duration) && duration > 0 ? duration : null;
  if (to !== null && to <= (from ?? 0)) return O.problems.order;
  if (known !== null && ((from !== null && from >= known) || (to !== null && to > known + 0.05))) return fmt(O.problems.past, { s: round(known) });
  return '';
}

/** Where the clip starts and ends, as they are sent: only what he set (a start of 0 is the whole file's own start). */
function ends(file, start, end) {
  if (!file.video) return {};
  const from = secondsOf(start);
  const to = secondsOf(end);
  return { ...(from > 0 ? { clipStart: from } : {}), ...(to !== null && to > 0 ? { clipEnd: to } : {}) };
}

export const clipsBody = ({ scene, file, start, end }, versionId) => ({ sceneId: scene.id, kind: VIDEO[file.kind], assetId: file.id, versionId, ...ends(file, start, end) });

/**
 * The script with his file on the line: the scene shows his media (a clip it played before goes), and a file he calls
 * AI-generated sets the flags the platforms need. The script he was shown is not changed; a new one is returned.
 */
export function packageWith(pkg, { scene, file, name, fit, start, end }) {
  const scenes = list(pkg?.scenes).map((s) => {
    if (s.id !== scene.id) return s;
    const { broll: _clip, ...rest } = s;
    const caption = s.visual?.type === 'media' && s.visual.caption ? { caption: s.visual.caption } : {};
    const how = fitShown(scene, file) && FITS.includes(fit) && fit !== 'speed' ? { fit } : {};
    return { ...rest, visual: { type: 'media', assetId: file.id, label: name, ...caption, ...how, ...ends(file, start, end) } };
  });
  if (name !== AI) return { ...pkg, scenes };
  return {
    ...pkg, scenes,
    disclosures: { ...pkg.disclosures, aiGeneratedVisuals: true },
    platforms: { ...pkg.platforms, instagram: { ...pkg.platforms?.instagram, isAiGenerated: true } },
  };
}

// ---- what a new version would cost him ----
const WAITING_POSTS = new Set(['pending', 'scheduled', 'missed']); // the posts a new version cancels with the OK (src/content/store.js)

/** The OK and the waiting posts of GET /api/content/:id, as PUT .../package compares them. */
export const believesOf = (detail) => Object.freeze({
  approvalId: list(detail?.approvals).find((a) => a.decision === 'approved' && !a.revoked_at)?.id ?? null,
  waitingPostIds: Object.freeze(list(detail?.posts).filter((p) => WAITING_POSTS.has(p.state)).map((p) => p.id)),
});
/** What is sent while he has not said yes: no OK and no waiting post. A server that finds one refuses and saves nothing. */
export const NO_OK = Object.freeze({ approvalId: null, waitingPostIds: Object.freeze([]) });
export const costsOk = (believes) => Boolean(believes.approvalId) || believes.waitingPostIds.length > 0;
/** Posted or being posted somewhere: a new version would cancel the posts that still wait, and no new OK can be given. */
export const isPosted = (itemState) => itemState === 'uploading' || itemState === 'published';
/** The server takes no clip on these (presenter-actions.js LOCKED): it says why itself. */
export const takesNoClip = (itemState) => itemState === 'approved' || itemState === 'scheduled' || isPosted(itemState);
