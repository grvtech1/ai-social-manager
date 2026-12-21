// spec.mjs - load a reel.spec.json (paths relative to the spec), resolve events, derive the page spec the browser consumes.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PAGE_DIR } from './paths.mjs';
import { EngineError } from './result.mjs';
import { checkSpecPaths, formatIssue, isObject } from './specpaths.mjs';
import { isShotSpec, shotPageFields } from './shot-profile.mjs';

export const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const posix = (p) => p.split(path.sep).join('/');

/** a JSON file of the spec (the spec itself or its timeline): broken JSON is the author's mistake = spec_invalid, not a bug of ours (fix round 1, Sonnet H1) */
function readSpecJson(f, what) {
  try { return readJson(f); } catch (e) { throw new EngineError('spec_invalid', `${what} ${f}: cannot be read as JSON (${e.message})`); }
}

/** what is wrong with the SHAPE of a loaded spec (text), or null: the types every reader relies on. Without this a wrong type surfaced as a TypeError deep inside a tool = `internal` */
function shapeProblem(raw) {
  if (!isObject(raw)) return 'the spec must be a JSON object';
  const bad = [];
  for (const k of ['scenes', 'assets', 'audio', 'mouth']) if (raw[k] != null && !isObject(raw[k])) bad.push(`"${k}" must be an object`);
  for (const k of ['beats', 'chapters', 'counter']) if (raw[k] != null && !Array.isArray(raw[k])) bad.push(`"${k}" must be a list`);
  if (Array.isArray(raw.beats) && !raw.beats.every(isObject)) bad.push('every entry of "beats" must be an object');
  return bad.length ? bad.join('; ') : null;
}

/**
 * opts.paths 'warn' (default: print a WARNING per bad path, load anyway) | 'strict' (throw EngineError spec_path_outside before any file is read).
 * opts.allowOutside = the CLI flag --allow-outside-paths (strict errors become warnings); when the caller passes nothing it is read from the process arguments,
 * so a tool that only calls loadSpec(file) honours the flag too. A spec can never grant it to itself. The result carries pathIssues and allowOutside.
 */
export function loadSpec(file, { paths = 'warn', allowOutside = process.argv.includes('--allow-outside-paths') } = {}) {
  if (paths !== 'warn' && paths !== 'strict') throw new Error(`loadSpec paths must be 'warn' or 'strict', got ${paths}`);
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) throw new EngineError('spec_invalid', `spec not found: ${abs}`);
  const dir = path.dirname(abs);
  const raw = readSpecJson(abs, 'spec');
  const shape = shapeProblem(raw);
  if (shape) throw new EngineError('spec_invalid', `spec ${abs}: ${shape}`);
  const pathIssues = checkSpecPaths({ dir, raw });
  if (pathIssues.length && paths === 'strict' && !allowOutside) {
    throw new EngineError('spec_path_outside', `spec ${abs}: ${pathIssues.length} bad path(s)\n  ${pathIssues.map(formatIssue).join('\n  ')}\n`
      + 'paths must be relative and inside the spec folder (scratch is a machine setting); to run it anyway pass --allow-outside-paths', { issues: pathIssues });
  }
  for (const i of pathIssues) console.error(`WARNING: spec path ${formatIssue(i)} (${allowOutside ? 'allowed by --allow-outside-paths' : 'a warning here; the strict tools refuse it unless --allow-outside-paths is given'})`);
  const rel = (p) => (p ? path.resolve(dir, p) : null);
  const timeline = raw.timeline && fs.existsSync(rel(raw.timeline)) ? readSpecJson(rel(raw.timeline), 'timeline') : null;
  const sourcesText = raw.sources && fs.existsSync(rel(raw.sources)) ? fs.readFileSync(rel(raw.sources), 'utf8') : null;
  return { file: abs, dir, raw, rel, timeline, sourcesText, pathIssues, allowOutside };
}

export const specFps = (S) => S.raw.fps ?? 30;
export const specDuration = (S) => S.raw.duration ?? S.timeline?.dur;
export const evTime = (S, name) => S.timeline?.ev?.[name];
/** the mouth schedule file: the spec's own, else the shared default. A shot (no voice, closed-mouth placeholder) gets mouth-shot.json beside the default so it never shares a file with a reel (another fps, a real schedule) */
export const mouthPath = (S, fallback) => S.rel(S.raw.mouth?.schedule) || (isShotSpec(S.raw) ? path.join(path.dirname(fallback), 'mouth-shot.json') : fallback);

/** tracker slots with absolute times (slot.t wins, else the named timeline event) */
export function resolveSlots(S) {
  return (S.raw.tracker?.slots || []).map((s) => ({ ...s, t: s.t ?? evTime(S, s.ev) }));
}

const mulberry = (seed) => { let a = seed | 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

/** pose schedule [[t, pose]] from beat starts + beat.poseEvents (absolute times), consecutive repeats dropped */
export function poseSchedule(beats) {
  const all = [];
  beats.forEach((b) => { all.push([b.a, b.pose || 'rest']); (b.poseEvents || []).forEach(([t, p]) => all.push([t, p])); });
  all.sort((x, y) => x[0] - y[0]);
  return all.filter((e, i) => i === 0 || e[1] !== all[i - 1][1]);
}

/** deterministic blink times: every 2.4-4.2 s, never within 0.45 s after a pose change (the crossfade) */
export function autoBlinks(duration, poses, seed = 7) {
  const r = mulberry(seed), changes = poses.slice(1).map((p) => p[0]), out = [];
  for (let t = 1.1 + r(); t < duration; t += 2.4 + 1.8 * r()) {
    const hit = changes.find((c) => t >= c - 0.15 && t < c + 0.45);
    out.push(+(hit !== undefined ? hit + 0.5 : t).toFixed(3));
  }
  return out;
}

export function pageSpec(S) {
  const { raw } = S;
  const fps = specFps(S), duration = specDuration(S);
  const shot = isShotSpec(raw) ? shotPageFields(duration) : null;          // a shot has no chapters or headline, the page reads one of each: an empty chapter and headline (page/ stays as it is)
  const defTrans = raw.transition || { type: 'cut', dur: 0 };
  const beats = (raw.beats || []).map((b, i) => ({
    mouth: 'schedule', tracker: true, chips: [], events: [], params: {}, ...b, ...(shot ? { headline: shot.headline } : {}),
    in: i === 0 ? { type: 'cut', dur: 0 } : { ...defTrans, ...(b.in || {}) },
  }));
  const poses = poseSchedule(beats);
  const scenes = Object.fromEntries(Object.entries(raw.scenes || {}).map(([id, p]) => [id, '/reel/' + posix(path.relative(S.dir, S.rel(p)))]));
  return {
    version: 1, title: raw.title || '', fps, duration, size: raw.size || [1080, 1920],
    chapters: shot ? shot.chapters : raw.chapters || [], counter: raw.counter || [],
    tracker: raw.tracker ? { ...raw.tracker, slots: resolveSlots(S) } : null,
    motion: { drift: 1, parallax: 1, float: 1, glint: 1, grain: 1, bloom: 1, ...(raw.motion || {}) },
    beats, poses, scenes, events: S.timeline?.ev || {},
    blinks: raw.presenter?.blinks || autoBlinks(duration, poses),
    poseFade: raw.presenter?.fade ?? 0,          // seconds the new pose dissolves in over the old one; 0 = hard swap (no double exposure)
    // v1.3b opt-ins (page/reactprops.js, the idle scale of the served rig): undefined when unused, so JSON.stringify leaves the page spec and every key as before
    props: raw.presenter?.props === true ? (raw.presenter.propEvents || []) : undefined,
    idle: raw.presenter?.idle,
  };
}

/** hash of everything that changes pixels: page spec + mouth schedule + engine page code + scene files */
export function contentHash(S, extraFiles = []) {
  const h = crypto.createHash('sha1');
  h.update(JSON.stringify(pageSpec(S)));
  const files = [...extraFiles];
  for (const f of fs.readdirSync(PAGE_DIR)) files.push(path.join(PAGE_DIR, f));
  for (const p of Object.values(S.raw.scenes || {})) files.push(S.rel(p));
  files.filter((f) => fs.existsSync(f)).sort().forEach((f) => { h.update(f); h.update(fs.readFileSync(f)); });
  return h.digest('hex').slice(0, 16);
}

/** beat index covering t (a <= t < b); the last beat also owns t == duration; -1 when t is outside */
export function beatIndexAt(beats, t) {
  for (let i = 0; i < beats.length; i++) if (t >= beats[i].a - 1e-9 && (t < beats[i].b - 1e-9 || (i === beats.length - 1 && t <= beats[i].b + 1e-9))) return i;
  return -1;
}
