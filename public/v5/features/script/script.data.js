// App v5 P1B (PR B4): the GET /api/content/:id/looks answer (P1B-PLAN section 3) -> one plain, deeply frozen screen state.
// Nothing here throws on a damaged answer: it gives an empty state that says 'unknown', and the screen shows a Reload.
import { LOOKS } from '../home/home.model.js';

const KNOWN_LOOKS = new Set(LOOKS.map((l) => l.key));
const FRAME_KINDS = new Set(['take', 'page', 'card', 'sample', 'none']);

const text = (v) => (typeof v === 'string' ? v : '');
const orNull = (v) => (typeof v === 'string' && v ? v : null);
const int = (v, fallback) => (Number.isInteger(v) && v >= 0 ? v : fallback);
const seconds = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const array = (v) => (Array.isArray(v) ? v : []);

/** Only an address under a known folder of this app reaches an <img>: never another site, a protocol or another path. */
const FRAME_PREFIXES = Object.freeze(['/files/', '/api/takes/', '/v5/looks/']);
const ownPath = (url) => {
  if (typeof url !== 'string' || !/^\/[^\s\\]*$/.test(url) || /%2e|%2f|%5c|\.\.|\/\//i.test(url)) return null;
  return FRAME_PREFIXES.some((p) => url.startsWith(p) && url.length > p.length) ? url : null;
};

/** 'hinglish' and 'hi-Latn' -> 'hi-Latn' (his words are Hinglish); 'hi' stays; English and anything else -> no lang attribute. */
const langAttr = (lang) => {
  const l = text(lang).toLowerCase();
  return l === 'hinglish' || l === 'hi-latn' ? 'hi-Latn' : l === 'hi' ? 'hi' : '';
};

const frameOf = (f) => {
  const kind = FRAME_KINDS.has(f?.kind) ? f.kind : 'none';
  return Object.freeze({ kind, url: kind === 'none' || kind === 'card' ? null : ownPath(f.url), text: orNull(f?.text), real: f?.real === true });
};

// A look key this screen does not know (a newer server) stays as it is and is flagged: the line is planned, not "missing".
const lineOf = (l, i) => Object.freeze({
  lineId: l.lineId,
  n: Number.isInteger(l.n) ? l.n : i + 1,
  role: text(l.role),
  narration: text(l.narration),
  at: seconds(l.at),
  look: orNull(l.look),
  ...(orNull(l.look) && !KNOWN_LOOKS.has(l.look) ? { unknownLook: true } : {}),
  source: l.source === 'ai' || l.source === 'owner' ? l.source : null,
  reason: text(l.reason),
  rev: int(l.rev, 0),
  frame: frameOf(l.frame),
  pickId: orNull(l.pickId),
});

/** The line the server answered to PUT /api/content/:id/looks/:lineId ({ line }), cleaned like every line; null when it is not one. */
export const lineFromAnswer = (answer) => {
  const l = answer?.line;
  return l && typeof l === 'object' && typeof l.lineId === 'string' && l.lineId ? lineOf(l, 0) : null;
};

/**
 * Next: Make. Make has no screen of its own yet (P1D), so this opens the video page of the second interface for this video.
 * "/?ui=2" switches this browser to that interface and the fragment survives the redirect.
 */
export const makeHref = (id) => `/?ui=2#/videos/${encodeURIComponent(id)}`;

const hookOf =(h, i) => Object.freeze({
  index: Number.isInteger(h.index) ? h.index : i,
  text: text(h.text),
  rationale: text(h.rationale),
  checksPassed: Number.isInteger(h.checksPassed) ? h.checksPassed : null,
  checksTotal: Number.isInteger(h.checksTotal) ? h.checksTotal : null,
  chosen: h.chosen === true,
  overTime: h.overTime === true,
});

const lookOf = (l) => Object.freeze({ key: l.key, label: text(l.label), tag: text(l.tag), mixable: l.mixable !== false });

const scriptOf = (s) => Object.freeze({ state: typeof s?.state === 'string' ? s.state : 'unknown', error: orNull(s?.error), jobId: orNull(s?.jobId) });

const hookPickOf = (p) => (p && typeof p === 'object' ? Object.freeze({ reason: text(p.reason), undoId: orNull(p.undoId) }) : null);

/**
 * data = the answer's `data` (the v2 transport already unwraps { ok, data, error }).
 * approval = { approved, scheduled } from the video page: the looks answer does not carry it, and it decides the "needs a new OK" strips.
 */
export function fromLooks(data, { approved = false, scheduled = false } = {}) {
  const d = data && typeof data === 'object' && !Array.isArray(data) && data.script ? data : null;
  const lines = d ? array(d.lines).filter((l) => l && typeof l.lineId === 'string' && l.lineId).map(lineOf) : [];
  return Object.freeze({
    script: scriptOf(d?.script),
    title: text(d?.title),
    lang: langAttr(d?.lang),
    madeAs: d?.madeAs === 'face' ? 'face' : 'ai',
    seconds: seconds(d?.seconds),
    lineCount: Number.isInteger(d?.lineCount) ? d.lineCount : lines.length,
    unplanned: Number.isInteger(d?.unplanned) ? d.unplanned : lines.filter((l) => l.look === null).length,
    canWrite: d?.canWrite === true,
    lines: Object.freeze(lines),
    hooks: Object.freeze(array(d?.hooks).filter((h) => h && typeof h === 'object').map(hookOf)),
    hookPick: hookPickOf(d?.hookPick),
    looks: Object.freeze(array(d?.looks).filter((l) => l && typeof l.key === 'string').map(lookOf)),
    approval: Object.freeze({ approved: approved === true, scheduled: scheduled === true }),
  });
}
