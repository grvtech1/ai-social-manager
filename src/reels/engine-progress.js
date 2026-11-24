// R3-PORT: everything the app reads from the reel engine's stdout (plan sections 2 and 4.7).
//
// The child process is only as trusted as a web page: its output is DATA. Three rules follow.
//  1. Memory is bounded whatever it prints. Lines are cut at 16 KB by a splitter that keeps at most one partial line; the
//     log keeps at most 300 events and the tail at most 20 lines of 300 characters.
//  2. A progress event is built from NUMBERS the parser read (digits only, bounded) and from this file's own English words.
//     The child's text never reaches a job event THROUGH A PROGRESS LINE: a hostile scene cannot put words into the job log that way.
//     The only child text that can reach a job's error is the short detail of a few failure codes (engine-runner.js withDetail), cut
//     to 160 characters with control characters and absolute paths removed (cleanText below), and the job boundary (jobs/engine-reels.js)
//     wraps every other unexpected error in plain words.
//  3. The final line `RESULT {json}` is accepted only when it is ASCII, at most 8192 JSON characters, valid JSON and it fits the
//     zod schema below. Unknown fields are dropped. The caller still has to check it against what it knows (exit code, tool).
//
// Every pattern below is anchored and uses bounded quantifiers on a bounded slice of the line, so a hostile line cannot
// make a regular expression run long (a test feeds 16 KB lines of the worst shapes).
import { z } from 'zod';
import { stripAbsPaths } from '../core/strip-paths.js';

export const PROGRESS_LIMITS = Object.freeze({
  maxLine: 16_384, // one line of child output; the rest of a longer line is dropped
  maxKept: 300, // one line of the tail
  tailLines: 20,
  maxLogged: 300, // job events from one run
  lockLogEveryMs: 30_000, // the same lock place is repeated at most this often
});
export const RESULT_LIMITS = Object.freeze({ maxJson: 8192 });

// ---- lines ----

/**
 * Split a text stream into lines. `push(text)` for each decoded chunk, `end()` once at the close.
 * onLine(text, { truncated }): a line longer than `maxLine` is cut to `maxLine` characters and flagged; its rest is skipped
 * up to the next newline, so memory never holds more than one line. "\r\n" and "\n" both end a line.
 */
export function createLineSplitter({ onLine, maxLine = PROGRESS_LIMITS.maxLine } = {}) {
  let buf = '';
  let cut = false;
  const flush = () => {
    onLine(buf.endsWith('\r') ? buf.slice(0, -1) : buf, { truncated: cut });
    buf = '';
    cut = false;
  };
  return {
    push(text) {
      let rest = String(text);
      while (rest.length > 0) {
        const nl = rest.indexOf('\n');
        const piece = nl === -1 ? rest : rest.slice(0, nl);
        rest = nl === -1 ? '' : rest.slice(nl + 1);
        if (!cut) buf += piece;
        if (buf.length > maxLine) {
          buf = buf.slice(0, maxLine);
          cut = true;
        }
        if (nl !== -1) flush();
      }
    },
    end() {
      if (buf !== '' || cut) flush();
    },
  };
}

// ---- progress ----

const plural = (n, one, many) => (n === 1 ? one : many);
const secsText = (s) => String(Math.round(s * 10) / 10);

// [kind, which part of the line to read, pattern, builder]. The builders use only the numbers the pattern captured.
const HEAD = (t) => t.slice(0, 400);
const TAIL = (t) => t.slice(-160);
const RULES = [
  ['plan', HEAD, /^render \S.{0,300}?: (\d{1,6}) cached, (\d{1,6}) to render/, (m, t) => {
    const cached = Number(m[1]);
    const toRender = Number(m[2]);
    const total = cached + toRender;
    const preview = t.includes(', PREVIEW ');
    return { data: { total, cached, toRender, preview }, message: `Plan: ${total} ${plural(total, 'window', 'windows')}, ${cached} reused, ${toRender} to make${preview ? ' (preview size)' : ''}` };
  }],
  ['estimate', TAIL, / = (\d{1,9}) frames, estimate ~(\d{1,6}(?:\.\d{1,3})?) min at /, (m) => ({ data: { frames: Number(m[1]), minutes: Number(m[2]) }, message: `Estimate: about ${m[2]} min for ${m[1]} frames` })],
  ['window', HEAD, /^w(\d{1,4}) \[[^\]\n]{1,40}\] (\d{1,7}) frames in (\d{1,7}(?:\.\d{1,3})?) s = /, (m) => ({ data: { k: Number(m[1]), frames: Number(m[2]), secs: Number(m[3]) }, message: `Window ${Number(m[1])} ready (${m[2]} frames in ${secsText(Number(m[3]))} s)` })],
  ['reused', HEAD, /^w(\d{1,4}) was rendered by someone else while we waited: reused/, (m) => ({ data: { k: Number(m[1]) }, message: `Window ${Number(m[1])} was made by another render, so it is reused` })],
  ['recheck', HEAD, /^w(\d{1,4}): its neighbour changed, rolling changes\/min re-checked: [^\n]{1,80} (OK|FAIL)$/, (m) => ({
    data: { k: Number(m[1]), ok: m[2] === 'OK' }, level: m[2] === 'OK' ? 'info' : 'warn', message: `Window ${Number(m[1])} was checked again after a neighbour changed: ${m[2] === 'OK' ? 'passed' : 'failed'}`,
  })],
  ['lock', HEAD, /^render lock: waiting \(position (\d{1,4}|\?) of (\d{1,4});/, (m) => {
    const position = m[1] === '?' ? null : Number(m[1]); // the engine prints "?" when its own ticket is not in the list
    return { data: { position, queueLength: Number(m[2]) }, message: position === null ? 'Waiting for the render lock' : `Waiting for the render lock (place ${position} of ${Number(m[2])})` };
  }],
  ['gpu', HEAD, /^gpu: ([A-Za-z0-9_.-]{1,40})$/, (m) => ({ data: { gpu: m[1] }, message: `Using the ${m[1]} graphics path` })],
  ['ready', HEAD, /^windows ready \(/, () => ({ data: {}, message: 'All windows are ready' })],
  ['done', HEAD, /^DONE /, () => ({ data: {}, message: 'The video is put together' })],
  ['pruned', HEAD, /^pruned (\d{1,6}) stale window file\(s\) of this reel/, (m) => ({ data: { count: Number(m[1]) }, message: `Removed ${m[1]} old window ${plural(Number(m[1]), 'file', 'files')}` })],
];

/** One progress line -> { kind, message, level, data }, or null for any other line. `data` holds numbers and short names only. */
export function parseProgressLine(line) {
  if (typeof line !== 'string') return null;
  const text = line.trim();
  if (text === '') return null;
  for (const [kind, part, re, build] of RULES) {
    if (kind === 'estimate' && !text.startsWith('to render:')) continue;
    const m = re.exec(part(text));
    if (m) return Object.freeze({ kind, level: 'info', ...build(m, text) });
  }
  return null;
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

/** Text from the child made safe to show: cut first (bounded work), control characters gone, absolute paths stripped, one line. */
export function cleanText(text, max = PROGRESS_LIMITS.maxKept) {
  return stripAbsPaths(String(text ?? '').slice(0, max * 2).replace(CONTROL, ' ')).replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * Turns the lines of one engine run into job events. `log(message, data, level)` is the job's own log function.
 * line(text, { truncated }), snapshot() -> { total, cached, toRender, done, percent, waiting, logged }, tail() -> the last lines (cleaned).
 */
export function createProgressTracker({ log = () => {}, now = Date.now, limits = {} } = {}) {
  const L = { ...PROGRESS_LIMITS, ...limits };
  let s = { total: null, cached: 0, toRender: null, done: 0, waiting: false, logged: 0 };
  let ring = [];
  let lastLock = null;
  let noticed = false;

  const percent = () => (s.toRender === null ? null : s.toRender === 0 ? 100 : Math.min(100, Math.round((s.done / s.toRender) * 100)));
  const snapshot = () => Object.freeze({ total: s.total, cached: s.cached, toRender: s.toRender, done: s.done, percent: percent(), waiting: s.waiting, logged: s.logged });
  const progress = () => ({ progress: { done: s.done, toRender: s.toRender, percent: percent() } });

  const emit = (message, level) => {
    if (s.logged >= L.maxLogged) {
      if (!noticed) {
        noticed = true;
        log('Progress lines are no longer shown (too many). The render goes on.', progress(), 'warn');
      }
      return;
    }
    s = { ...s, logged: s.logged + 1 };
    log(message, progress(), level);
  };

  const windowMessage = (e) => {
    if (s.toRender === null || s.toRender < 1) return e.message;
    return e.kind === 'window'
      ? `Window ${s.done} of ${s.toRender} ready (${e.data.frames} frames in ${secsText(e.data.secs)} s)`
      : `Window ${s.done} of ${s.toRender} was made by another render, so it is reused`;
  };

  const lockIsNew = (d) => {
    const at = now();
    const same = lastLock && lastLock.position === d.position && lastLock.queueLength === d.queueLength;
    if (same && at - lastLock.at < L.lockLogEveryMs) return false;
    lastLock = { ...d, at };
    return true;
  };

  return {
    line(text, { truncated = false } = {}) {
      const kept = cleanText(text, L.maxKept);
      if (kept === '') return;
      ring = [...ring, kept].slice(-L.tailLines);
      const e = truncated ? null : parseProgressLine(String(text));
      if (e?.kind !== 'lock' && s.waiting) s = { ...s, waiting: false };
      if (!e) return;
      if (e.kind === 'plan') s = { ...s, total: e.data.total, cached: e.data.cached, toRender: e.data.toRender };
      if (e.kind === 'window' || e.kind === 'reused') s = { ...s, done: s.done + 1 };
      if (e.kind === 'lock') {
        s = { ...s, waiting: true };
        if (!lockIsNew(e.data)) return;
      }
      emit(e.kind === 'window' || e.kind === 'reused' ? windowMessage(e) : e.message, e.level);
    },
    snapshot,
    tail: () => Object.freeze([...ring]),
  };
}

// ---- the RESULT line ----

const int = (max) => z.number().int().min(0).max(max);
const text = (max) => z.string().max(max);
const num = (max) => z.number().finite().min(0).max(max);
// Text and lists that are only shown to a person are CUT to the length the app keeps, never refused: the engine itself cuts a long
// line to strings of 500 characters (+ "...") and lists of 50, and its lists of addresses and warnings have no limit of their own.
// A refused line would hide the real reason of a failure. What the app compares or needs exactly (paths, codes, names) stays strict.
const cutText = (max) => z.string().transform((v) => v.slice(0, max));
const cutList = (item, max) => z.array(item).transform((list) => list.slice(0, max));

// `tool` is any short name, not only a tool of the engine: a tool_missing result carries the name of the missing program in
// the same field (lib/result.mjs merges the failure details over it). The caller checks it for an ok result only.
const RESULT_SCHEMA = z.object({
  v: z.literal(1),
  tool: text(60).min(1),
  ok: z.boolean(),
  code: z.string().regex(/^[a-z][a-z_]{0,39}$/),
  exit: int(255),
  retryable: z.boolean(),
  message: text(RESULT_LIMITS.maxJson),
  spec: text(1024).optional(),
  reelId: text(64).optional(),
  windows: z.object({ total: int(100_000), cached: int(100_000), rendered: int(100_000) }).optional(),
  gpu: z.object({ requested: text(20).optional(), used: text(40).optional(), verified: z.boolean().optional(), slowPath: z.boolean().optional(), renderer: cutText(300).nullable().optional(), reason: text(40).optional() }).optional(),
  lock: z.object({ waitedS: num(1e7) }).optional(),
  outputs: z.array(z.object({ kind: text(20), path: text(1024), bytes: int(2 ** 40), sha256: z.string().regex(/^[0-9a-f]{64}$/).optional() })).max(50).optional(),
  secs: num(1e8).optional(),
  // the exact range preview (preview.mjs, Slice 1A): the frames [f0, f1) it made and the audio it took (mode none = a silent preview)
  range: z.object({ f0: int(1e7), f1: int(1e7), frames: int(1e7), start: num(1e5), end: num(1e5), fps: int(120) }).optional(),
  audio: z.object({ mode: z.enum(['full', 'pretrimmed', 'none']), file: text(1024).nullable() }).optional(),
  warnings: cutList(z.object({ code: text(60), msg: cutText(1000) }), 100).optional(),
  truncated: z.boolean().optional(),
  // what a failure adds (README, "The RESULT line"); only what the app turns into a message
  reason: text(40).optional(),
  position: int(10_000).optional(),
  queueLength: int(10_000).optional(),
  waitedMin: num(1e6).optional(),
  drive: text(40).optional(),
  freeMB: num(1e9).optional(),
  minMB: num(1e9).optional(),
  failures: cutList(z.object({ check: text(60), t: z.number().finite().nullable().optional(), msg: cutText(500) }), 50).optional(),
  lint: z.object({ errors: int(1e6), warnings: int(1e6) }).partial().optional(),
  urls: cutList(cutText(300), 20).optional(),
});

const deepFreeze = (v) => {
  if (v !== null && typeof v === 'object') for (const x of Object.values(v)) deepFreeze(x);
  return Object.freeze(v);
};

/**
 * The text of a line that should be `RESULT {json}` -> { ok: true, result } or { ok: false, reason, fields? }.
 * reason: missing (not a RESULT line) | too_long | not_ascii | not_json | schema (fields = at most 3 field names, never values).
 */
export function parseResultLine(line) {
  if (typeof line !== 'string' || !line.startsWith('RESULT ')) return { ok: false, reason: 'missing' };
  const json = line.slice(7);
  if (json.length > RESULT_LIMITS.maxJson) return { ok: false, reason: 'too_long' };
  if (/[^\x20-\x7e]/.test(json)) return { ok: false, reason: 'not_ascii' };
  let value;
  try {
    value = JSON.parse(json);
  } catch {
    return { ok: false, reason: 'not_json' };
  }
  const parsed = RESULT_SCHEMA.safeParse(value);
  if (!parsed.success) return { ok: false, reason: 'schema', fields: [...new Set(parsed.error.issues.map((i) => i.path.join('.') || '(line)'))].slice(0, 3).map((f) => f.slice(0, 60)) };
  return { ok: true, result: deepFreeze(parsed.data) };
}
