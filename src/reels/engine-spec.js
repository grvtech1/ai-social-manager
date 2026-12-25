// R3-PORT: THE schema and sanitizer for a reel engine spec (reel.spec.json). One file on purpose: a reviewer reads every rule here.
//
// Threat model. The spec is written by agents, so it is UNTRUSTED text. Scene code (JavaScript) is trusted no
// further than a web page and runs in Chrome with its sandbox on and the network blocked (engine side). This file
// guards what the APP does with the spec: which files it reads and copies, how much work it allows, what it hands the engine.
//
// What comes out. validateEngineSpec returns { spec, files, dropped }:
//   spec    a NEW deeply frozen object (the input is never changed or frozen). Every path is written back normalized
//           ("./scenes/a.js" -> "scenes/a.js"). `scratch` is gone. `mouth.schedule` is always "out/mouth.json".
//   files   every file the spec names: { field, kind, from, to }. `from` = path in the reel folder, `to` = path in
//           the snapshot (the same, except the mouth schedule, which always lands at out/mouth.json).
//   dropped what was removed and why (only `scratch`).
// Errors are AppError with details [{ field, reason, value, kind }] (at most 20), never a host path:
//   engine_spec_path_outside   a path field is refused (rule 3) or leads through a link,
//   engine_spec_invalid        anything else (rules 1, 2, 4 to 8).
// Both are 422 and never retry.
//
// THE RULES (each one is a test in test/reels-engine-spec.test.js)
//  1. Size. The spec file is at most 1 MB (read through a bounded buffer, so a growing file cannot fill memory).
//     It must be JSON, and a JSON object. Depth <= 12, <= 100,000 values, strings <= 1,000 characters, lists
//     <= 2,000 entries, objects <= 500 keys, key names <= 100 characters, every number finite and |n| <= 1e7
//     (JSON can say 1e999 = Infinity; an object in memory can hold NaN). Checked FIRST, by an iterative scan, before
//     any other code looks at the document.
//  2. Names. The names __proto__, constructor and prototype are refused as a key anywhere. Only these top-level
//     fields exist (deny by default: a field this list does not know could hide a path): see topLevelKeys.
//     Scene ids, beat ids, a beat's scene and pose names, and pose-event names are plain names: letters, digits, "_"
//     and "-" (1 to 64). `audio` may only hold voice and mix, `mouth` only vo and schedule: every value inside them is a path.
//  3. Paths. EVERY path field (timeline, sources, audio.voice, audio.mix, mouth.vo, mouth.schedule, each value of
//     scenes and assets, and each key of assets, which becomes the URL /assets/<key>) obeys specPathProblem:
//     a relative path with "/" between folders, at most 260 characters, naming a file. REFUSED: not text; empty or
//     blank; a control character or NUL; any character outside printable ASCII (no look-alike letters, no right-to-left
//     marks, no names Windows could fold to another name); a backslash; a leading "/" (absolute) or "//" (network share); a drive
//     letter ("C:x" too); any ":" (drive, or an NTFS data stream); a web address (http://, file:// ... data: javascript:);
//     a ".." part (even one that would stay inside: no reason to write it); a part that ends in a dot or a space (Windows
//     drops them, so the path names another file); a Windows device name (CON, NUL, COM1, CONIN$ ...) with or without an
//     extension; the characters < > " | ? *; a trailing "/" (a folder, not a file); "." alone.
//     This is the engine's own sanitizer (lib/specpaths.mjs) plus: backslash, "..", the wildcard characters and the
//     folder forms are refused too, because the engine's local server answers a backslash with 403 anyway.
//  4. Links. After the text rule, each file path is walked part by part from the real (resolved) reel folder with
//     lstat: a symbolic link or junction ANYWHERE on the way is refused, even one that points inside the reel
//     (the snapshot refuses them too), and the real path of the final file must still be inside the reel folder.
//     A part that does not exist yet ends the walk (the snapshot reports a missing file).
//  5. `scratch` is the app's own setting (src/reels/engine-config.js). Whatever the spec says (absolute, relative, any
//     type) is DROPPED and reported in `dropped`: it is never an error and never reaches the engine.
//  6. `mouth.schedule`: in the sanitized spec it is ALWAYS "out/mouth.json" (a `mouth` section without one gets it too:
//     the engine would otherwise use its shared out/ folder). The file the spec named is copied there by the snapshot.
//     A named schedule that is outside the reel folder (rule 3) is refused, like every path: copy the file into the reel.
//  7. Work limits. `duration` is required, a number > 0 and <= 900 seconds (windows to render and disk needed come from
//     it); fps 1 to 120 whole; size two whole numbers 16 to 4320; every beat has a, b with 0 <= a <= b <= duration + 0.05.
//     At most 200 scenes, 500 assets, 600 beats; title <= 200 characters.
//  8. Not checked here, on purpose: what the beats SAY (lint-spec does that), HTML inside text (scene code is already
//     arbitrary JavaScript; the containment is Chrome's sandbox, the CSP and the dead proxy of the engine), or whether
//     the named files exist (the snapshot reports that).
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { AppError } from '../core/errors.js';
import { sha256 } from '../core/util.js';

export const ENGINE_SPEC_LIMITS = Object.freeze({
  maxBytes: 1_048_576,
  maxDepth: 12,
  maxNodes: 100_000,
  maxString: 1000,
  maxPath: 260,
  maxArray: 2000,
  maxKeys: 500,
  maxKeyLength: 100,
  maxScenes: 200,
  maxAssets: 500,
  maxBeats: 600,
  maxTitle: 200,
  maxNumber: 1e7,
  maxDurationS: 900,
  beatSlackS: 0.05,
  maxIssues: 20,
  topLevelKeys: Object.freeze(['version', 'title', 'fps', 'duration', 'size', 'scratch', 'timeline', 'sources', 'derived', 'audio', 'mouth', 'scenes', 'assets',
    'chapters', 'counter', 'tracker', 'motion', 'transition', 'presenter', 'beats', 'lint', 'payoffWords', 'namedSources']),
});
const L = ENGINE_SPEC_LIMITS;

export const MOUTH_SCHEDULE_TARGET = 'out/mouth.json';
const SPEC_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.spec\.json$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const PATH_CONTAINERS = new Set(['audio', 'mouth', 'scenes', 'assets']);
export const RESERVED = /^(con|prn|aux|nul|clock\$|conin\$|conout\$|com[1-9]|lpt[1-9])(\..*)?$/i;

// ---- rule 3: the text of a path ----

/** Why this text is not an allowed spec path (plain words), or null when it is fine. No disk access. */
export function specPathProblem(p) {
  if (typeof p !== 'string') return 'is not a path (a text value is required)';
  if (p.trim() === '') return 'is empty';
  if (p.length > L.maxPath) return `is longer than ${L.maxPath} characters`;
  if (/[\u0000-\u001f\u007f]/.test(p)) return 'has a control character in it';
  if (/[^ -~]/.test(p)) return 'has a character that is not plain ASCII (letters, digits and common signs only)';
  if (p.includes('\\')) return 'has a backslash in it (use "/" between folders)';
  if (/^\/\//.test(p)) return 'is a network address (//server/share), not a file in the reel folder';
  if (p.startsWith('/')) return 'starts with "/": an absolute path (it must be relative to the reel folder)';
  if (/^[A-Za-z]:/.test(p)) return 'starts with a drive letter: an absolute path (it must be relative to the reel folder)';
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(p) || /^(data|javascript|blob|about|mailto|vbscript):/i.test(p)) return 'is a web address, not a file in the reel folder';
  if (p.includes(':')) return 'has a ":" in it (a drive letter or a hidden Windows data stream)';
  if (p.endsWith('/')) return 'names a folder, not a file';
  const parts = p.split('/');
  if (parts.includes('..')) return 'goes outside the reel folder (it has a ".." part)';
  if (parts.every((part) => part === '' || part === '.')) return 'names the reel folder itself, not a file';
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (/[. ]$/.test(part)) return `has a part ("${part}") that ends in a dot or a space (Windows drops it, so it names another file)`;
    if (RESERVED.test(part)) return `has a part ("${part}") that is a reserved Windows device name`;
    if (/[<>"|?*]/.test(part)) return `has a part ("${part}") with a character Windows does not allow in a name`;
  }
  return null;
}

/** "./scenes//a.js" -> "scenes/a.js". Call only after specPathProblem said null. */
export const normalizeSpecPath = (p) => path.posix.normalize(p);

// ---- rule 4: links and the real path ----

/** true when f is root or below it. Separator-aware ("reel-evil" is not inside "reel"); case-blind on Windows. */
export function isInside(root, f) {
  const fold = (x) => (process.platform === 'win32' ? x.toLowerCase() : x);
  const r = fold(path.resolve(root));
  const x = fold(path.resolve(f));
  return x === r || x.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
}

const sameFolder = (a, b) => (process.platform === 'win32' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));

/**
 * Why the file `rel` (already normalized) cannot be used from the real reel folder `realRoot`, or null.
 * Walks the parts with lstat: any link or junction on the way is refused; a part that is missing ends the walk.
 */
export function pathChainProblem(realRoot, rel, lstat = fs.lstatSync) {
  let cur = realRoot;
  for (const part of rel.split('/')) {
    cur = path.join(cur, part);
    let st;
    try {
      st = lstat(cur);
    } catch (err) {
      return err.code === 'ENOENT' || err.code === 'ENOTDIR' ? null : 'cannot be looked at';
    }
    if (st.isSymbolicLink()) return 'goes through a link or junction, which is not allowed';
  }
  let real;
  try {
    real = fs.realpathSync.native(cur);
  } catch {
    return 'cannot be resolved';
  }
  return isInside(realRoot, real) ? null : 'resolves outside the reel folder';
}

// ---- issues and errors ----

// Text from the spec is echoed in messages (at most 80 characters): the signs that start HTML are replaced, so a message is safe to show anywhere.
const echo = (s) => String(s).replace(/[<>&]/g, '?');
const excerpt = (v) => echo(typeof v === 'string' ? v.slice(0, 80) : v === undefined ? '' : JSON.stringify(v)?.slice(0, 80) ?? '');
const issue = (field, reason, value, kind = 'shape') => Object.freeze({ field: echo(field), reason: echo(reason), value: excerpt(value), kind });

function specError(issues) {
  const shown = issues.slice(0, L.maxIssues);
  const path_ = shown.some((i) => i.kind === 'path');
  const text = (i) => (i.kind === 'path' && i.value !== '' ? `${i.field} = ${JSON.stringify(i.value)}: ${i.reason}` : `${i.field}: ${i.reason}`);
  const more = issues.length > 3 ? ` (and ${Math.min(issues.length, L.maxIssues) - 3} more)` : '';
  const lead = path_ ? 'The reel spec names a file that is not allowed: ' : 'The reel spec is not valid: ';
  return new AppError(path_ ? 'engine_spec_path_outside' : 'engine_spec_invalid', `${lead}${shown.slice(0, 3).map(text).join('; ')}${more}.`, {
    status: 422,
    details: shown,
    hint: path_ ? 'Every file in the spec must be inside the reel folder and named with a relative path such as scenes/a.js. Copy the file into the folder and fix the name.' : 'Fix the spec and try again.',
  });
}

const fail = (field, reason, value) => specError([issue(field, reason, value)]);

// ---- rules 1 and 2: the iterative scan (before anything else reads the document) ----

function scanLimits(root) {
  const issues = [];
  const add = (field, reason, value) => { if (issues.length < L.maxIssues) issues.push(issue(field || '(spec)', reason, value)); };
  const stack = [{ v: root, field: '', depth: 0 }];
  let nodes = 0;
  while (stack.length && issues.length < L.maxIssues) {
    const { v, field, depth } = stack.pop();
    nodes += 1;
    if (nodes > L.maxNodes) { add(field, `has more than ${L.maxNodes} values in the whole spec`); break; }
    if (v === null || v === undefined || typeof v === 'boolean') continue;
    if (typeof v === 'string') { if (v.length > L.maxString) add(field, `is longer than ${L.maxString} characters`); continue; }
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) add(field, 'is not a finite number', String(v));
      else if (Math.abs(v) > L.maxNumber) add(field, `is a number outside -${L.maxNumber} to ${L.maxNumber}`, v);
      continue;
    }
    if (typeof v !== 'object') { add(field, 'is not plain JSON data'); continue; }
    if (depth > L.maxDepth) { add(field, `is nested more than ${L.maxDepth} levels deep`); continue; }
    if (Array.isArray(v)) {
      if (v.length > L.maxArray) { add(field, `is a list of more than ${L.maxArray} entries`); continue; }
      for (let i = v.length - 1; i >= 0; i -= 1) stack.push({ v: v[i], field: `${field}[${i}]`, depth: depth + 1 });
      continue;
    }
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) { add(field, 'is not plain JSON data'); continue; }
    const keys = Object.keys(v);
    if (keys.length > L.maxKeys) { add(field, `has more than ${L.maxKeys} fields`); continue; }
    for (let i = keys.length - 1; i >= 0; i -= 1) {
      const key = keys[i];
      const at = field ? `${field}.${key}` : key;
      if (FORBIDDEN_KEYS.has(key)) add(at, `uses the name "${key}", which is not allowed`);
      else if (key.length > L.maxKeyLength) add(field, `has a field name longer than ${L.maxKeyLength} characters`, key);
      else stack.push({ v: v[key], field: at, depth: depth + 1 });
    }
  }
  return issues;
}

// ---- the schema (rules 2, 3, 7) ----

const filePath = z.string({ error: 'is not a path (a text value is required)' }).superRefine((p, ctx) => {
  const why = specPathProblem(p);
  if (why) ctx.addIssue({ code: 'custom', message: why });
});
const idName = z.string({ error: 'must be a plain name' }).regex(ID, 'must be a plain name: letters, digits, "_" and "-" only (1 to 64 characters)');
const dim = z.number().int().min(16).max(4320);
const plainObject = z.record(z.string(), z.unknown());

const beatSchema = z.looseObject({
  id: idName,
  a: z.number().min(0),
  b: z.number().min(0),
  scene: idName.optional(),
  pose: idName.optional(),
  poseEvents: z.array(z.tuple([z.number(), idName])).max(L.maxArray).optional(),
});

const specSchema = z.looseObject({
  version: z.literal(1).optional(),
  title: z.string().max(L.maxTitle).optional(),
  fps: z.number().int().min(1).max(120).optional(),
  duration: z.number().gt(0).max(L.maxDurationS),
  size: z.tuple([dim, dim]).optional(),
  scratch: z.unknown().optional(), // rule 5: dropped, never checked
  timeline: filePath.optional(),
  sources: filePath.optional(),
  derived: z.array(z.string()).max(L.maxArray).optional(),
  audio: z.strictObject({ voice: filePath.optional(), mix: filePath.optional() }).optional(),
  mouth: z.strictObject({ vo: filePath.optional(), schedule: filePath.optional() }).optional(),
  scenes: z.record(z.string(), filePath).optional(),
  assets: z.record(z.string(), filePath).optional(),
  chapters: z.array(plainObject).max(L.maxArray).optional(),
  counter: z.array(plainObject).max(L.maxArray).optional(),
  tracker: plainObject.optional(),
  motion: z.union([plainObject, z.literal(false)]).optional(),
  transition: plainObject.optional(),
  presenter: plainObject.optional(),
  lint: plainObject.optional(),
  payoffWords: z.array(z.string()).max(L.maxArray).optional(),
  namedSources: z.array(z.string()).max(L.maxArray).optional(),
  beats: z.array(beatSchema).max(L.maxBeats).optional(),
}).superRefine((spec, ctx) => {
  (spec.beats ?? []).forEach((beat, i) => {
    if (beat.b < beat.a) ctx.addIssue({ code: 'custom', path: ['beats', i, 'b'], message: 'ends before it starts' });
    else if (beat.b > spec.duration + L.beatSlackS) ctx.addIssue({ code: 'custom', path: ['beats', i, 'b'], message: 'ends after the end of the reel (duration)' });
  });
});

const valueAt = (obj, keys) => keys.reduce((o, k) => (o !== null && typeof o === 'object' ? o[k] : undefined), obj);
const noun = { string: 'text', number: 'a number', object: 'an object', record: 'an object', array: 'a list', tuple: 'a list', boolean: 'yes or no' };
const zodDefault = /^(Invalid input|Too (big|small)|Unrecognized key)/;

/** A zod issue in plain words. */
function describe(z_) {
  if (!zodDefault.test(z_.message)) return z_.message; // a message written in this file (custom rule, regex text, error: '...')
  switch (z_.code) {
    case 'invalid_type': return /received undefined/.test(z_.message) ? 'is missing' : `must be ${noun[z_.expected] ?? z_.expected}`;
    case 'too_big': return z_.origin === 'string' ? `is longer than ${z_.maximum} characters` : z_.origin === 'array' ? `has more than ${z_.maximum} entries` : `must be at most ${z_.maximum}`;
    case 'too_small': return z_.origin === 'number' && !z_.inclusive ? `must be more than ${z_.minimum}` : `must be at least ${z_.minimum}`;
    case 'invalid_value': return `must be ${(z_.values ?? []).map(String).join(' or ')}`;
    case 'unrecognized_keys': return `has a field the reel engine does not read here: ${(z_.keys ?? []).join(', ')}`;
    default: return z_.message;
  }
}

/** A zod issue is a PATH issue when it is about a value that is a path: timeline, sources, or an entry inside audio, mouth, scenes, assets. */
const isPathIssue = (p) => p[0] === 'timeline' || p[0] === 'sources' || (PATH_CONTAINERS.has(p[0]) && p.length >= 2);

function schemaIssues(raw) {
  const parsed = specSchema.safeParse(raw);
  if (parsed.success) return { data: parsed.data, issues: [] };
  const issues = parsed.error.issues.map((z_) => {
    const p = z_.path.map(String);
    return issue(p.join('.') || '(spec)', describe(z_), valueAt(raw, p), isPathIssue(p) ? 'path' : 'shape');
  });
  return { data: null, issues };
}

/** Rules 2 and 3 for the names the schema cannot see: top-level fields, scene ids, asset names (they become /assets/<name>). */
function nameIssues(raw) {
  const issues = [];
  for (const key of Object.keys(raw)) {
    if (!L.topLevelKeys.includes(key)) issues.push(issue(key, 'is not a field the reel engine in the app knows (it could hide a path, so it is refused)'));
  }
  const names = (obj) => (obj !== null && typeof obj === 'object' && !Array.isArray(obj) ? Object.keys(obj) : []);
  const scenes = names(raw.scenes);
  if (scenes.length > L.maxScenes) issues.push(issue('scenes', `has more than ${L.maxScenes} scenes`));
  for (const id of scenes) if (!ID.test(id)) issues.push(issue('scenes', 'has a scene name that is not a plain name (letters, digits, "_" and "-" only, 1 to 64 characters)', id));
  const assets = names(raw.assets);
  if (assets.length > L.maxAssets) issues.push(issue('assets', `has more than ${L.maxAssets} assets`));
  for (const name of assets) {
    const why = specPathProblem(name);
    if (why) issues.push(issue('assets', `has an asset name that ${why}`, name, 'path'));
  }
  return issues;
}

// ---- the result ----

const deepFreeze = (v) => {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    Object.values(v).forEach(deepFreeze);
  }
  return v;
};

const file = (field, kind, from, to = from) => Object.freeze({ field, kind, from, to });

function sanitized(data) {
  const { scratch, ...rest } = structuredClone(data);
  const n = normalizeSpecPath;
  const paths = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, n(v)]));
  const spec = {
    ...rest,
    ...(rest.timeline && { timeline: n(rest.timeline) }),
    ...(rest.sources && { sources: n(rest.sources) }),
    ...(rest.audio && { audio: { ...(rest.audio.voice && { voice: n(rest.audio.voice) }), ...(rest.audio.mix && { mix: n(rest.audio.mix) }) } }),
    ...(rest.mouth && { mouth: { ...(rest.mouth.vo && { vo: n(rest.mouth.vo) }), schedule: MOUTH_SCHEDULE_TARGET } }),
    ...(rest.scenes && { scenes: paths(rest.scenes) }),
    ...(rest.assets && { assets: paths(rest.assets) }),
  };
  const named = [['timeline', 'timeline', spec.timeline], ['sources', 'sources', spec.sources], ['audio.voice', 'audio', spec.audio?.voice], ['audio.mix', 'audio', spec.audio?.mix], ['mouth.vo', 'audio', spec.mouth?.vo]];
  const files = [
    ...named.filter(([, , p]) => p).map(([field, kind, p]) => file(field, kind, p)),
    ...(data.mouth?.schedule ? [file('mouth.schedule', 'mouth-schedule', n(data.mouth.schedule), MOUTH_SCHEDULE_TARGET)] : []),
    ...Object.entries(spec.scenes ?? {}).map(([id, p]) => file(`scenes.${id}`, 'scene', p)),
    ...Object.entries(spec.assets ?? {}).map(([name, p]) => file(`assets.${name}`, 'asset', p)),
  ];
  const dropped = scratch === undefined ? [] : [Object.freeze({ field: 'scratch', reason: "scratch is the app's own setting, so the value in the spec is ignored" })];
  return { spec, files, dropped };
}

const realFolder = (dir) => {
  try {
    return fs.realpathSync.native(dir);
  } catch {
    throw fail('(reel folder)', 'is not there');
  }
};

/**
 * Check an already parsed spec against every rule and return { spec, files, dropped } (see the top of this file).
 * `projectDir` is the reel folder. `_lstat` is for tests.
 */
export function validateEngineSpec(raw, { projectDir, _lstat = fs.lstatSync } = {}) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw fail('(spec)', 'must be a JSON object');
  const limits = scanLimits(raw);
  if (limits.length) throw specError(limits);
  const { data, issues } = schemaIssues(raw);
  const all = [...issues, ...nameIssues(raw)];
  if (all.length) throw specError(all);
  const realRoot = realFolder(projectDir);
  const out = sanitized(data);
  const links = out.files.flatMap((f) => {
    const why = pathChainProblem(realRoot, f.from, _lstat);
    return why ? [issue(f.field, why, f.from, 'path')] : [];
  });
  if (links.length) throw specError(links);
  return Object.freeze({ spec: deepFreeze(out.spec), files: Object.freeze(out.files), dropped: Object.freeze(out.dropped) });
}

/**
 * Read the spec text through a bounded buffer: at most maxBytes + 1 bytes are ever held. The open handle must be the file
 * that was looked at (lstat `st`): a link swapped in between the look and the open is refused.
 */
function readBounded(fileName, st) {
  const fd = fs.openSync(fileName, 'r');
  try {
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.ino !== st.ino || fst.dev !== st.dev) throw fail('(spec file)', 'changed while it was being read');
    const buf = Buffer.alloc(L.maxBytes + 1);
    let n = 0;
    while (n < buf.length) {
      const got = fs.readSync(fd, buf, n, buf.length - n, n);
      if (got === 0) break;
      n += got;
    }
    return { text: buf.subarray(0, Math.min(n, L.maxBytes)).toString('utf8'), bytes: n };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Load `specFile` (an absolute path of a *.spec.json that sits directly in the reel folder `projectDir`), parse it and
 * validate it. Returns what validateEngineSpec returns plus specName, specBytes and specSha256 (the sha256 of the bytes that were read and parsed: the one read the app judged).
 */
export function loadEngineSpec({ projectDir, specFile, _lstat = fs.lstatSync } = {}) {
  if (typeof specFile !== 'string' || !path.isAbsolute(specFile)) throw fail('(spec file)', 'must be a full path');
  const realRoot = realFolder(projectDir);
  const name = path.basename(specFile);
  if (!SPEC_NAME.test(name)) throw fail('(spec file)', 'must be named something.spec.json (letters, digits, "." "_" "-")');
  let folder;
  try {
    folder = fs.realpathSync.native(path.dirname(specFile));
  } catch {
    throw fail('(spec file)', 'is not in the reel folder');
  }
  if (!sameFolder(folder, realRoot)) throw fail('(spec file)', 'must sit directly in the reel folder');
  const target = path.join(realRoot, name);
  let st;
  try {
    st = _lstat(target);
  } catch {
    throw fail('(spec file)', 'is not there');
  }
  if (st.isSymbolicLink()) throw fail('(spec file)', 'is a link or junction, which is not allowed');
  if (!st.isFile()) throw fail('(spec file)', 'is not a regular file');
  if (st.nlink > 1) throw fail('(spec file)', 'is a hard link (another name for the same file), which is not allowed');
  if (st.size > L.maxBytes) throw fail('(spec file)', 'is bigger than 1 MB');
  const { text, bytes } = readBounded(target, st);
  if (bytes > L.maxBytes) throw fail('(spec file)', 'is bigger than 1 MB');
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    // Only the place of the mistake is reported: the parser's own message quotes the file, and a file that is not the spec must not be echoed.
    const at = /position (\d+)/.exec(String(err.message));
    throw fail('(spec file)', `is not valid JSON${at ? ` (at character ${at[1]})` : ''}`);
  }
  return Object.freeze({ ...validateEngineSpec(raw, { projectDir: realRoot, _lstat }), specName: name, specBytes: bytes, specSha256: sha256(text) });
}
