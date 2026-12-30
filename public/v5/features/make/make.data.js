// App v5 P1D (PR D4): the GET /api/content/:id/make answer (P1D-PLAN PR D2), the estimates and the preflight -> one plain,
// frozen screen state. Nothing here throws on a damaged answer: unknown parts become empty or "not checked", never "ready".
import { withoutFileNames } from '../../core/file-names.js';
import { LOOKS } from '../home/home.model.js';
import { STRINGS } from '../../strings/en.js';
import { ownPath } from '../../core/own-path.js';
import { APPLY_LOOKS } from './next.model.js';
import { failureOf } from './master-failure.js';

const KNOWN = new Set(LOOKS.map((l) => l.key));
const SHOT_STATES = new Set(['none', 'queued', 'making', 'paused', 'ready', 'failed', 'gone']);
const WAITS = new Set(['none', 'drive', 'kaggle', 'disk', 'setup']);
const SCREEN_STATES = new Set(['ready', 'recording', 'no_script', 'no_lines']);
const TIMING_BASES = new Set(['measured', 'script_pace', 'none']);
const FRESH = new Set(['fresh', 'stale', 'unverified']);
const PROOF_KINDS = new Set(['page', 'recording']);
const BLOCKS = new Set(['media', 'opening', 'first', 'demo']); // src/looks/shot-blocks.js
/** { look: why } for the looks this line cannot take: a block, or 'clips' (two other lines have the AI clips); anything else is dropped. */
const shutOf = (s) => Object.freeze(Object.fromEntries(Object.entries(object(s)).filter(([look, why]) => KNOWN.has(look) && (BLOCKS.has(why) || why === 'clips' || why === 'picks'))));
const PROOF_STATES = new Set(['ok', 'capture_required', 'source_check']);
/**
 * A line's proof as the server says it: { kind, status } for a demo step, { kind, status: null } for a page or recording outside a
 * demo, or null. An unknown status, or no status and no known kind, is no claim either way.
 */
const evidenceOf = (e) => {
  if (e?.status === null && PROOF_KINDS.has(e.kind)) return Object.freeze({ kind: e.kind, status: null });
  return e && PROOF_STATES.has(e.status) ? Object.freeze({ kind: PROOF_KINDS.has(e.kind) ? e.kind : null, status: e.status }) : null;
};
/** A known basis with its length; anything else is { none, null } (no length is shown without a known basis). */
const timingOf = (t) => {
  const basis = TIMING_BASES.has(t?.basis) ? t.basis : 'none';
  return Object.freeze({ basis, seconds: basis === 'none' ? null : num(t?.seconds) });
};

const text = (v) => (typeof v === 'string' ? v : '');
const orNull = (v) => (typeof v === 'string' && v ? v : null);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const int = (v, fallback) => (Number.isInteger(v) && v >= 0 ? v : fallback);
const array = (v) => (Array.isArray(v) ? v : []);
const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

/**
 * Only this app's media reaches an <img> or <audio>: a file under /files/ or /v5/looks/ (the shared allow-list), or one of
 * the exact media routes: a still of a take (GET /api/takes/:id/frame?t=) and a shot preview (P1D D3, GET
 * /api/content/:id/shots/:lineId/preview?look=). Never any other /api/ address, another site, a protocol or a parent folder.
 */
const MEDIA_FOLDERS = Object.freeze(['/files/', '/v5/looks/']);
const CLIP_ROUTE = /^\/api\/content\/[\w-]{1,80}\/clips\/[\w-]{1,80}$/;
const MEDIA_ROUTES = Object.freeze([
  /^\/api\/takes\/[\w-]{1,80}\/frame\?t=\d{1,5}(\.\d{1,2})?$/, // seconds as the app writes them: 3, 1.3 (Edit), 15.85 (Studio)
  new RegExp(`^/api/content/[\\w-]{1,80}/shots/[\\w-]{1,80}/preview\\?look=(${LOOKS.map((l) => l.key).join('|')})$`),
  CLIP_ROUTE, // a made AI clip (a video: watched by a link, never used as a picture)
]);
export const mediaPath = (url) => (ownPath(url, MEDIA_FOLDERS) ?? (ownPath(url, ['/api/']) && MEDIA_ROUTES.some((r) => r.test(url)) ? url : null));
/** The preview of a 3D shot is an MP4 on the engine's laptop-only route: a link to open, never an <img>. Only that exact route counts. */
const MOVIE_ROUTE = /^\/api\/engine-reels\/preview\/job_[0-9a-z]{6,40}$/;
const moviePath = (url) => (typeof url === 'string' && MOVIE_ROUTE.test(url) ? url : null);
const ID = /^[\w-]{1,80}$/;
const idOk = (v) => typeof v === 'string' && ID.test(v);

const langAttr = (lang) => {
  const l = text(lang).toLowerCase();
  return l === 'hinglish' || l === 'hi-latn' ? 'hi-Latn' : l === 'hi' ? 'hi' : '';
};

const frameOf = (f) => {
  const kind = ['take', 'page', 'card', 'sample'].includes(f?.kind) ? f.kind : 'none';
  return Object.freeze({ kind, url: kind === 'card' || kind === 'none' ? null : mediaPath(f.url), text: orNull(f?.text) });
};

const samplesOf = (s) => Object.freeze(Object.fromEntries(Object.entries(object(s)).filter(([k]) => KNOWN.has(k)).map(([k, v]) => [k, mediaPath(v)]).filter(([, v]) => v)));

const lineOf = (l, i) => Object.freeze({
  lineId: l.lineId,
  n: Number.isInteger(l.n) ? l.n : i + 1,
  role: text(l.role),
  text: text(l.text),
  start: num(l.start),
  end: num(l.end),
  timeApprox: l.timeApprox !== false,
  look: KNOWN.has(l.look) ? l.look : null,
  source: l.source === 'ai' || l.source === 'owner' ? l.source : null,
  reason: withoutFileNames(text(l.reason)),
  rev: int(l.rev, 0),
  frame: frameOf(l.frame),
  samples: samplesOf(l.samples),
  pickId: orNull(l.pickId),
  inVideo: l.inVideo === true,
  long3d: l.long3d === true,
  noPage: l.noPage === true,
  shut: shutOf(l.shut),
  nothing3d: l.nothing3d === true,
  show3d: text(l.show3d),
  object3d: text(l.object3d),
  canApply: typeof l.canApply === 'boolean' ? l.canApply : null, // a 3D line only (switch on): its saved full-size shot can go into the video (true) or not (false); null = not said
  remakeBlock: BLOCKS.has(l.remakeBlock) ? l.remakeBlock : null, // why a NEW shot of its look would be refused, also where the one the video shows may stay (and for an AI clip: the first shot, a demo step)
  block: BLOCKS.has(l.block) ? l.block : null, // why the shot of its look cannot go into this line (his own media, or the opening); null = nothing
  // the one length of the line (the server's: board, 3D length check and shot job all use it); seconds only through num()
  timing: timingOf(l.timing),
  evidence: evidenceOf(l.evidence),
});

/**
 * What each look can do, as the server sends it (state.capabilities). Explicit booleans win. A missing or damaged entry (an old
 * server) is conservative: it can go into the video only when the app already knew it could (APPLY_LOOKS), it has no preview
 * claim, and a look that cannot go in is "preview_only". A partial answer never makes 3D or Paper drawing applicable.
 */
const capabilityOf = (key, c) => {
  const e = object(c);
  const canApply = typeof e.canApply === 'boolean' ? e.canApply : APPLY_LOOKS.includes(key);
  const canPreview = typeof e.canPreview === 'boolean' ? e.canPreview : false;
  const limit = e.limit === 'preview_only' || e.limit === null ? e.limit : canApply ? null : 'preview_only';
  return Object.freeze({ canPreview, canApply, limit });
};

const INSTANT = new Set(['face', 'text']); // previews that need no render, so no PC check

/**
 * A look the server could not check (or did not answer for) is `null`: shown as "not checked", never as ready. When this
 * PC's checks failed to load, every look that renders is "not checked" too; Your face and Text card are not blocked.
 */
const availOf = (key, a, pcChecked) => {
  if ((!pcChecked && !INSTANT.has(key)) || !a || typeof a !== 'object' || ![true, false].includes(a.available)) {
    return Object.freeze({ available: null, reason: STRINGS.make.notCheckedReason, fix: STRINGS.make.notCheckedFix, waits: 'none' });
  }
  return Object.freeze({ available: a.available, reason: text(a.reason), fix: text(a.fix), waits: WAITS.has(a.waits) ? a.waits : 'none' });
};

const errorOf = (e) => (e && typeof e === 'object' ? Object.freeze({ message: text(e.message), fix: text(e.fix) }) : null);

const aheadOf = (a) => Object.freeze({ type: text(a?.type), contentId: text(a?.contentId), lineId: orNull(a?.lineId) });

/**
 * P06 C1, a 3D shot only. `master` = the full-size shot { state, position, progress, bytes, error: { why } | null, jobId } (sent while the switch is on; a
 * damaged one is "none"); the engine's own failure text is kept as a reason (master-failure.js), never as text. `saved` = the reader's verdict
 * { verdict, reason } of the shot saved for the line (sent whenever the line has one; a Paper drawing line has it with a `pick` only). Neither is sent when there is nothing to say: null.
 */
const MASTER_STATES = new Set([...SHOT_STATES, 'saved']);
const VERDICTS = new Set(['verified', 'unverified', 'stale', 'gone']);
const SOUNDS = new Set(['ready', 'fallback', 'silent', 'saved', 'none']); // the sound of a Repair shot: the job's (ready, fallback, silent) or the saved shot's (saved, none)
const masterOf = (m) => (m && typeof m === 'object' && !Array.isArray(m) ? Object.freeze({
  state: MASTER_STATES.has(m.state) ? m.state : 'none',
  position: int(m.position, null),
  progress: num(m.progress) !== null && m.progress <= 100 ? Math.round(m.progress) : null,
  bytes: num(m.bytes),
  error: m.error && typeof m.error === 'object' ? Object.freeze({ why: failureOf(m.error) }) : null,
  ...(SOUNDS.has(m.sound) ? { sound: m.sound } : {}), // only a Repair shot has one
  jobId: idOk(m.jobId) ? m.jobId : null, // the job to save; the answer that queued the shot also carries it (make.actions.js)
}) : null);
/** P08 C5: a shot he chose for the line (a clip from his reels, his own Paper drawing): { route, url, from? } with the address of the saved clip (and, for a clip from his reels, the second it starts at), else null. */
const PICK_ROUTES = new Set(['stage-range', 'riso-still', 'riso-segment']);
const pickOf = (p) => (p && typeof p === 'object' && PICK_ROUTES.has(p.route) && typeof p.url === 'string' && CLIP_ROUTE.test(p.url)
  ? Object.freeze({ route: p.route, url: p.url, ...(p.route === 'stage-range' && Number.isFinite(p.from) && p.from >= 0 ? { from: p.from } : {}) }) : null); // from = the second of the reel a clip starts at (the saved shot's own range)
const savedOf = (v) => (VERDICTS.has(v?.verdict) ? Object.freeze({ verdict: v.verdict, reason: orNull(v.reason) }) : null);

/** What made a shot (looks/engine-record.js): an engine name it can be, an identity and a date that read as one; anything else is "not recorded". */
const MADE_BY = new Set(['Paper', 'Stage', '3D', 'AI clip', 'Page']);
const MADE_ID = /^[\w.-]{1,60}$/;
const madeOf = (m) => (MADE_BY.has(m?.engine) ? Object.freeze({
  engine: m.engine,
  id: typeof m.id === 'string' && MADE_ID.test(m.id) ? m.id : null,
  date: typeof m.date === 'string' && Number.isFinite(Date.parse(m.date)) ? m.date : null,
  newer: m.newer === true,
}) : null);

const shotOf = (s) => Object.freeze({
  ...(madeOf(s.madeWith) ? { madeWith: madeOf(s.madeWith) } : {}),
  lineId: s.lineId,
  look: s.look,
  state: SHOT_STATES.has(s.state) ? s.state : 'none',
  progress: num(s.progress) !== null && s.progress <= 100 ? Math.round(s.progress) : null,
  minutesLeft: Number.isInteger(s.minutesLeft) && s.minutesLeft > 0 ? s.minutesLeft : null,
  position: int(s.position, null),
  ahead: Object.freeze(array(s.ahead).filter((a) => a && typeof a === 'object').map(aheadOf)),
  previewUrl: mediaPath(s.previewUrl),
  movieUrl: s.look === '3d' ? moviePath(s.previewUrl) : null,
  seconds: num(s.seconds),
  error: errorOf(s.error),
  reason: text(s.reason),
  fresh: FRESH.has(s.fresh) ? s.fresh : null, // a ready 3D shot only: 'stale' = made for the same words at another length (the preview stays)
  needsShot: s.needsShot === true, // an AI clip line the script wrote no shot for: the screen asks him what the clip shows
  master: s.look === '3d' ? masterOf(s.master) : null,
  saved: s.look === '3d' || s.look === 'riso' ? savedOf(s.saved) : null,
  action: s.look === '3d' ? (['repair', 'object', 'gauge', 'compare'].includes(s.action) ? s.action : 'word') : null, // what a 3D shot shows: his choice (Word is the default)
  pick: s.look === '3d' || s.look === 'riso' ? pickOf(s.pick) : null, // a shot he chose for the line (switch on)
});

const estimateOf = (e) => Object.freeze({
  minutes: Number.isInteger(e?.minutes) && e.minutes > 0 ? e.minutes : null,
  label: text(e?.label),
  basis: ['history', 'instant', 'none'].includes(e?.basis) ? e.basis : 'none',
  samples: int(e?.samples, 0),
});

/** The estimates answer -> { loaded, byLine: { lineId: { look: estimate } }, totals }. Missing = not loaded (no time is shown). */
export function estimatesOf(answer) {
  const lines = array(answer?.lines).filter((l) => l && typeof l.lineId === 'string');
  if (!answer || typeof answer !== 'object' || !lines.length) return Object.freeze({ loaded: false, byLine: Object.freeze({}), totals: Object.freeze({ remainingMinutes: null, unknownShots: 0 }) });
  const byLine = Object.fromEntries(lines.map((l) => [l.lineId, Object.freeze(Object.fromEntries(Object.entries(object(l.byLook)).filter(([k]) => KNOWN.has(k)).map(([k, v]) => [k, estimateOf(v)])))]));
  const t = object(answer.totals);
  return Object.freeze({
    loaded: true,
    byLine: Object.freeze(byLine),
    totals: Object.freeze({ remainingMinutes: Number.isInteger(t.remainingMinutes) && t.remainingMinutes >= 0 ? t.remainingMinutes : null /* 0 = nothing left to make; null = no history */, unknownShots: int(t.unknownShots, 0) }),
  });
}

/** preflight: the GET /api/preflight answer, null when it failed (this PC was not checked), undefined when not asked. */
function pcOf(preflight) {
  if (preflight === null) return Object.freeze({ checked: false, diskBlocked: null });
  const disk = array(preflight?.checks).find((c) => c && c.id === 'disk' && c.level === 'block');
  return Object.freeze({ checked: true, diskBlocked: disk ? Object.freeze({ message: text(disk.message), fix: text(disk.fix) }) : null });
}

const voiceOf = (v) => Object.freeze({
  assetId: orNull(v?.assetId),
  matches: v?.matches === true ? true : v?.matches === false ? false : null,
  measured: v?.measured === true,
  audioUrl: mediaPath(v?.audioUrl),
  own: v?.own === true,
  readFrom: v?.readFrom === 'record-screen' ? 'record-screen' : null, // the one source the server stamps
  clip: v?.clip === 'camera' || v?.clip === 'avatar' ? v.clip : null, // the sound of the video is this clip's own
});

/**
 * The six looks in catalog order, each with its sticker class and the frame from his reels (null = drawn, the Text card).
 * `label` is the shared catalog label; `name` is what the Make screen calls it ("3D title"); `previewOnly` is the server's limit.
 */
const catalog = (caps) => Object.freeze(LOOKS.map((l) => Object.freeze({
  key: l.key,
  label: l.label,
  name: STRINGS.make.lookNames[l.key] ?? l.label,
  tag: l.tag,
  use: l.use,
  mixable: l.mixable,
  img: l.still ? `/v5/looks/${l.still}` : null,
  previewOnly: caps[l.key].limit === 'preview_only',
})));

/**
 * data = the make answer's `data` (the v2 transport unwraps { ok, data, error }).
 * estimates = GET .../looks/estimates data (or null); preflight = GET /api/preflight data, null when it failed.
 */
export function fromMake(data, { estimates = null, preflight = undefined } = {}) {
  const d = object(data);
  const item = object(d.item);
  const pc = pcOf(preflight);
  const lines = array(d.lines).filter((l) => l && idOk(l.lineId)).map(lineOf);
  const avail = object(d.availability);
  const caps = Object.freeze(Object.fromEntries(LOOKS.map((l) => [l.key, capabilityOf(l.key, object(d.capabilities)[l.key])])));
  const shots = array(d.shots).filter((s) => s && idOk(s.lineId) && KNOWN.has(s.look)).map(shotOf);
  return Object.freeze({
    ok: Boolean(data && typeof data === 'object' && Array.isArray(d.lines)),
    id: text(item.id),
    versionId: idOk(d.versionId) ? d.versionId : null, // the script version shown; every change sends it back (none = the server asks to reload)
    title: text(item.title),
    lang: langAttr(item.lang),
    state: SCREEN_STATES.has(d.state) ? d.state : lines.length ? 'ready' : 'no_lines',
    madeAs: d.madeAs === 'face' ? 'face' : 'ai',
    presenter: ['animated', 'camera', 'avatar', 'photo'].includes(d.presenter) ? d.presenter : '', // who is in the picture: what stands first, and where the voice comes from
    editable: d.editable === true, // Edit has his own takes to cut
    canWrite: d.canWrite === true,
    shotPromotion: d.shotPromotion === true, // Settings, Reel engine, "Save finished 3D shots": the full-size shot is drawn only while it is on
    seconds: num(d.seconds),
    unplanned: int(d.unplanned, lines.filter((l) => !l.look).length),
    approval: Object.freeze({ approved: item.approved === true, scheduled: item.scheduled === true }),
    itemState: text(item.state), // the video's own state (uploading, published ...); `state` above is this screen's
    pickId: orNull(d.pickId),
    lines: Object.freeze(lines),
    looks: catalog(caps),
    capabilities: caps, // what each look can do: canApply decides Next: Check; limit 'preview_only' is the tag before anything is made
    availability: Object.freeze(Object.fromEntries(LOOKS.map((l) => [l.key, availOf(l.key, avail[l.key], pc.checked)]))),
    estimates: estimatesOf(estimates ?? d.estimates),
    shots: Object.freeze(shots),
    voice: voiceOf(d.voice),
    queue: Object.freeze({ running: int(object(d.queue).running, 0), waiting: int(object(d.queue).waiting, 0) }),
    pc,
  });
}

/** A poll answer replaces the state only when it is a real answer; otherwise the last good state stays. */
export const nextState = (prev, answer, opts) => {
  const next = fromMake(answer, opts);
  return next.ok || !prev ? next : prev;
};
