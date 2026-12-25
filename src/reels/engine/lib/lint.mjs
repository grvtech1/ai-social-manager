// lint.mjs - pre-render spec lint (seconds, no browser). lintSpec(S, {range, poses, scanScenes}) -> {errors, warnings, stats}.
// Every error has a stable code so tests and the README can name it. Bar numbers come from ../bar.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { BAR, THEMES, TRANSITIONS, MOUTH_MODES, BUILTIN_SCENES } from '../bar.mjs';
import { MUSE_DIR, CACHE_DIR } from './paths.mjs';
import { presenterPlan, POSE_BBOX } from '../page/presenter-plan.js';
import { specFps, specDuration, resolveSlots } from './spec.mjs';
import { lintV11 } from './lint-v11.mjs';
import { checkV13 } from './sanitize-v13.mjs';
import { isShotSpec } from './shot-profile.mjs';
import { lintShot } from './lint-shot.mjs';
import { isRepairBeat, lintContact } from './repair-seat.mjs';
import { objectOf, objectTexts, lintObject } from './object-stop.mjs';

const BEAT_ID = /^[A-Za-z0-9_-]{1,64}$/;           // beat ids end up in file names (review.mjs strips/ and crops/): fix round 1, Opus M1

let TABLE = null;
/** pose bbox table: the r7 measurements + the cached bbox of the other rig poses (assets cache, built by lib/assets.mjs) */
export function poseTable() {
  if (!TABLE) { let extra = {}; try { extra = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, 'pose-bbox.json'), 'utf8')); } catch { /* cache not built yet */ } TABLE = { ...extra, ...POSE_BBOX }; }
  return TABLE;
}
export const rigPoses = () => Object.keys(JSON.parse(fs.readFileSync(path.join(MUSE_DIR, 'muse-rig.json'), 'utf8')).poses);

// ---- numbers: a number shown on screen must appear in the sources file (or be listed in spec.derived) ----
export const numbersIn = (s) => (String(s).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((t) => t.replace(/,/g, '').replace(/\.$/, ''));
const isIndex = (n) => /^\d$/.test(n);          // a single digit is a counter / index ("SAWAAL 1"), not a claim

const NUMBERY = /^[~<>≈≤≥+\-–]?\s*\d[\d,.]*\s*[A-Za-z%×]{0,5}(?:\s[\w .,/'()-]{0,24})?$/;
const NOT_DISPLAY = /px|rgb|#|url\(|translate|rotate|scale|calc|deg|\bms\b|viewBox|[=;{}<]|\.js|\.png|\.jpg|\.json|em$/;
/** display-like string literals with digits in a scene source: [{text, line}] */
export function sceneNumberStrings(file) {
  const out = [];
  fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    if (/^\s*(\/\/|\*)/.test(line)) return;
    for (const m of line.matchAll(/(['"`])((?:\\.|(?!\1).){1,48})\1/g)) {
      const s = m[2];
      if (/\d/.test(s) && NUMBERY.test(s.trim()) && !NOT_DISPLAY.test(s)) out.push({ text: s, line: i + 1 });
    }
  });
  return out;
}

function stringLeaves(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => stringLeaves(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => stringLeaves(x, out));
  return out;
}

function counterTexts(counter) {
  return (counter || []).map((c) => (c.to !== undefined && c.text ? c.text.replace('{n}', String(c.to)) : c.text)).filter(Boolean);
}

function onScreenTexts(S, beat) {
  const t = [];
  (beat.headline?.words || []).forEach((w) => t.push(w.w));
  (beat.chips || []).forEach((c) => t.push(c.v || '', c.s || ''));
  const object = objectOf(S, beat);                                        // a compare3d / gauge3d beat: its ids, colour and source text are not on screen, its numbers are
  t.push(...(object ? objectTexts(object, beat.params) : stringLeaves(beat.params)));
  return t;
}

// ---- headline words must be a contiguous run of one caption unit of timeline.caps, with the same spoken times ----
function matchHeadline(words, caps, tol = 0.03) {
  const hits = words.map((w) => {
    for (let u = 0; u < caps.length; u++) {
      const i = caps[u].words.findIndex((c) => c.w === w.w && Math.abs(c.t - w.t) <= tol);
      if (i >= 0) return { u, i };
    }
    return null;
  });
  const missing = words.filter((w, k) => !hits[k]).map((w) => `"${w.w}"@${w.t}`);
  if (missing.length) return { err: `word(s) not in timeline caps at that time: ${missing.join(', ')}` };
  const u0 = hits[0].u;
  if (hits.some((h) => h.u !== u0)) return { err: 'words come from different caption units' };
  for (let k = 1; k < hits.length; k++) if (hits[k].i !== hits[k - 1].i + 1) return { err: `words are not consecutive in caption unit ${u0} ("${words[k - 1].w}" then "${words[k].w}")` };
  return { unit: u0, from: hits[0].i, to: hits[hits.length - 1].i };
}

export function lintSpec(S, { range = null, poses = null, scanScenes = true, strict = false, v11 = true } = {}) {
  const errors = [], warnings = [];
  const E = (code, msg, beat) => errors.push({ code, msg, ...(beat ? { beat } : {}) });
  const W = (code, msg, beat) => warnings.push({ code, msg, ...(beat ? { beat } : {}) });
  const { raw, timeline } = S;
  const fps = specFps(S), dur = specDuration(S), tol = 0.5 / fps + 1e-6;
  const stats = { beats: 0 };
  for (const k of ['scenes', 'assets', 'audio', 'mouth']) if (raw[k] != null && (typeof raw[k] !== 'object' || Array.isArray(raw[k]))) E('SPEC', `spec.${k} must be a JSON object ({"name": "path"}), not a list or a single value`);
  checkV13(raw).forEach((i) => E('V13', `${i.field}: ${i.msg}`));      // v1.3 agent-written strings (closed enums / plain names); a spec without v1.3 options gives nothing
  if (!(fps > 0) || !(dur > 0)) { E('SPEC', 'fps and duration must be positive (spec.fps / spec.duration or timeline.dur)'); return { errors, warnings, stats }; }
  if (timeline && timeline.fps && timeline.fps !== fps) E('SPEC', `spec fps ${fps} != timeline fps ${timeline.fps}`);
  if (timeline && timeline.dur && Math.abs(timeline.dur - dur) > tol) E('SPEC', `spec duration ${dur} != timeline dur ${timeline.dur}`);
  const beatsAll = raw.beats || [];
  if (!beatsAll.length) { E('SPEC', 'spec has no beats'); return { errors, warnings, stats }; }
  if (isShotSpec(raw)) return lintShot(S, { errors, warnings, stats });          // the app's one-beat b-roll: its own small rule set (lib/lint-shot.mjs), not the reel's chapter / pose / headline / pacing rules
  const [r0, r1] = range || [0, dur];
  const overlapsRange = (b) => b.b > r0 + 1e-9 && b.a < r1 - 1e-9;
  const beats = beatsAll.filter(overlapsRange);
  stats.beats = beats.length;
  const poseNames = poses || rigPoses();

  // chapters vs timeline.segs
  const chapters = raw.chapters || [];
  if (!chapters.length) E('CHAPTER', 'spec has no chapters');
  chapters.forEach((c, i) => {
    if (!(c.a < c.b)) E('CHAPTER', `chapter ${c.id}: a >= b`);
    if (i > 0 && Math.abs(c.a - chapters[i - 1].b) > tol) E('CHAPTER', `chapter ${c.id} does not start where ${chapters[i - 1].id} ends (${chapters[i - 1].b} -> ${c.a})`);
    if (!c.label) E('CHAPTER', `chapter ${c.id}: missing strip label`);
  });
  if (timeline?.segs) {
    Object.entries(timeline.segs).forEach(([k, [a, b]]) => {
      const c = chapters.find((x) => x.id === k);
      if (!c) E('CHAPTER', `timeline seg "${k}" has no chapter in the spec`);
      else if (Math.abs(c.a - a) > 0.02 || Math.abs(c.b - b) > 0.02) E('CHAPTER', `chapter ${k} is ${c.a}-${c.b} but timeline.segs says ${a}-${b}: the strip would flip off the chapter time`);
    });
  }

  // order, gaps, overlaps
  const ids = new Set();
  beatsAll.forEach((b, i) => {
    if (!((typeof b.id === 'string' || typeof b.id === 'number') && BEAT_ID.test(String(b.id)))) E('SPEC', `beat id ${JSON.stringify(b.id ?? null)} is not a safe name: review.mjs uses beat ids in file names, so an id must be 1-64 characters of A-Z a-z 0-9 _ -`, typeof b.id === 'string' ? b.id : undefined);
    if (ids.has(b.id)) E('SPEC', `duplicate beat id ${b.id}`, b.id); ids.add(b.id);
    if (!(b.a < b.b)) E('ORDER', `beat ${b.id}: a (${b.a}) must be < b (${b.b})`, b.id);
    if (i > 0) {
      const p = beatsAll[i - 1];
      if (b.a < p.a - 1e-9) E('ORDER', `beat ${b.id} starts (${b.a}) before the previous beat ${p.id} starts (${p.a})`, b.id);
      else if (b.a < p.b - tol) E('OVERLAP', `beat ${p.id} (${p.a}-${p.b}) overlaps ${b.id} (${b.a}-${b.b})`, b.id);
      else if (b.a > p.b + tol) E('GAP', `gap ${p.b} -> ${b.a} between beats ${p.id} and ${b.id}`, b.id);
    }
  });
  if (Math.abs(beatsAll[0].a) > tol) E('GAP', `first beat starts at ${beatsAll[0].a}, not 0`, beatsAll[0].id);
  const last = beatsAll[beatsAll.length - 1];
  if (Math.abs(last.b - dur) > tol) E('GAP', `last beat ends at ${last.b}, duration is ${dur}`, last.id);

  const known = new Set(numbersIn(S.sourcesText || '')), derived = new Set((raw.derived || []).map(String));
  const numberErr = (n, where, beat) => { if (!(isIndex(n) || known.has(n) || derived.has(n))) E('NUMBER', `${n} (${where}) is not in the sources file; add it there or list it in spec.derived`, beat); };
  const sceneFiles = new Set();
  const checkPose = (p, where, id) => {
    if (!poseNames.includes(p)) { E('POSE', `${where}: unknown pose "${p}"`, id); return; }
    const bb = poseTable()[p];
    if (!bb) { W('POSE', `${where}: pose "${p}" has no bbox yet (run lib/assets.mjs once)`, id); return; }
    const plan = presenterPlan(p, poseTable());
    if (!plan.ok) E('POSE', `${where}: pose "${p}" would draw the head at scale ${plan.s.toFixed(2)} (< 0.85): it does not fit the presenter zone`, id);
  };

  beats.forEach((b) => {
    const id = b.id;
    if (b.b - b.a < BAR.minBeatS) E('ORDER', `beat ${id} lasts ${(b.b - b.a).toFixed(2)} s (< ${BAR.minBeatS} s)`, id);
    if (!THEMES.includes(b.theme)) E('THEME', `beat ${id}: theme "${b.theme}" is not paper|dark`, id);
    if (BUILTIN_SCENES.includes(b.scene)) E('PLACEHOLDER', `beat ${id} uses the built-in placeholder scene: a chapter author must replace it`, id);
    else if (!raw.scenes || !raw.scenes[b.scene]) E('SCENE', `beat ${id}: unknown scene "${b.scene}" (spec.scenes has ${Object.keys(raw.scenes || {}).join(', ') || 'none'})`, id);
    else if (!fs.existsSync(S.rel(raw.scenes[b.scene]))) E('SCENE', `beat ${id}: scene "${b.scene}" file missing: ${raw.scenes[b.scene]}`, id);
    else sceneFiles.add(raw.scenes[b.scene]);
    checkPose(b.pose, `beat ${id}`, id);
    (b.poseEvents || []).forEach(([t, p]) => { checkPose(p, `beat ${id} poseEvents`, id); if (t <= b.a || t >= b.b) E('POSE', `beat ${id}: poseEvent at ${t} is outside the beat`, id); });
    if (b.mouth !== undefined && !MOUTH_MODES.includes(b.mouth)) E('MOUTH', `beat ${id}: mouth "${b.mouth}" is not one of ${MOUTH_MODES.join('|')}`, id);
    if (b.in && b.in.type !== undefined && !TRANSITIONS.includes(b.in.type)) E('TRANSITION', `beat ${id}: transition "${b.in.type}" is not ${TRANSITIONS.join('|')}`, id);
    if (b.in && b.in.dur !== undefined && (b.in.dur < 0 || b.in.dur > 0.6)) E('TRANSITION', `beat ${id}: transition dur ${b.in.dur} outside 0-0.6 s`, id);
    (b.events || []).forEach((t) => { if (!(t > b.a && t < b.b)) E('EVENT', `beat ${id}: event time ${t} is outside (${b.a}, ${b.b})`, id); });
    if (isRepairBeat(S, b)) lintContact(S, b, E, { endS: Number.isFinite(b.b) ? b.b : undefined, what: 'beat' });      // a repair3d beat in a reel: the contact rules of a shot (SHOT-SEAT, SHOT-CONTACT)
    const object = objectOf(S, b);
    if (object) lintObject(S, b, object, E, { endS: Number.isFinite(b.b) ? b.b : undefined });      // SHOT-OBJECT, SHOT-STOP: the rules of a shot
    lintHeadline(b, timeline, E, W);
    if (S.sourcesText) onScreenTexts(S, b).forEach((txt) => numbersIn(txt).forEach((n) => numberErr(n, `beat ${id}`, id)));
  });

  // tracker + counters
  const slots = resolveSlots(S);
  if (raw.tracker) {
    if (slots.length < 1 || slots.length > 5) E('TRACKER', `tracker supports 1-5 slots, spec has ${slots.length}`);
    slots.forEach((s, i) => {
      if (s.t === undefined || !(s.t >= 0 && s.t <= dur)) E('TRACKER', `tracker slot ${i} (${s.ev || s.n}) has no valid time (unknown event or t out of range)`);
      if (i > 0 && s.t < slots[i - 1].t) E('TRACKER', `tracker slot ${i} lands before slot ${i - 1}`);
      if (S.sourcesText && s.n) numbersIn(s.n).forEach((n) => numberErr(n, `tracker slot ${i}`));
    });
  }
  if (S.sourcesText) counterTexts(raw.counter).forEach((txt) => numbersIn(txt).forEach((n) => numberErr(n, 'counter')));
  if (S.sourcesText && scanScenes) {
    for (const f of sceneFiles) for (const s of sceneNumberStrings(S.rel(f))) numbersIn(s.text).forEach((n) => numberErr(n, `${path.basename(f)}:${s.line} "${s.text}"`));
  }

  // pacing: changes/min, longest span without a change, light share
  const points = changePoints(beats, slots, r0, r1);
  const span = r1 - r0;
  stats.changes = points.length; stats.changesPerMin = +(points.length * 60 / span).toFixed(1);
  if (stats.changesPerMin < BAR.changesPerMinMin) E('CHANGES', `${stats.changesPerMin} visible changes/min over ${span.toFixed(1)} s (need >= ${BAR.changesPerMinMin}): add sub-events, pose changes or shorter beats`);
  beats.forEach((b) => {
    const pts = [Math.max(b.a, r0), ...(b.events || []), ...(b.poseEvents || []).map((e) => e[0]), ...slots.filter((s) => s.t > b.a && s.t < b.b).map((s) => s.t), Math.min(b.b, r1)].sort((x, y) => x - y);
    let worst = 0, at = pts[0];
    for (let i = 1; i < pts.length; i++) if (pts[i] - pts[i - 1] > worst) { worst = pts[i] - pts[i - 1]; at = pts[i - 1]; }
    if (worst > BAR.maxBeatGapS + 1e-6) E('GAPSPAN', `beat ${b.id}: ${worst.toFixed(2)} s without a change after ${at.toFixed(2)} s (limit ${BAR.maxBeatGapS} s): add a sub-event`, b.id);
  });
  const light = beats.reduce((a, b) => a + (b.theme === 'paper' ? Math.min(b.b, r1) - Math.max(b.a, r0) : 0), 0);
  stats.lightShare = +(light / span).toFixed(3);
  if (span >= 20 && (stats.lightShare < BAR.lightShare[0] || stats.lightShare > BAR.lightShare[1])) E('LIGHT', `light beats are ${(100 * stats.lightShare).toFixed(0)}% of the time (need ${Math.round(BAR.lightShare[0] * 100)}-${Math.round(BAR.lightShare[1] * 100)}%)`);
  else if (span < 20) W('LIGHT', `range is ${span.toFixed(1)} s: light/dark share (${(100 * stats.lightShare).toFixed(0)}%) is only checked on >= 20 s`);
  const distinct = new Set(beatsAll.flatMap((b) => [b.pose, ...(b.poseEvents || []).map((e) => e[1])]));
  stats.distinctPoses = distinct.size;
  if (!range && distinct.size < BAR.distinctPosesMin) E('POSE', `${distinct.size} distinct poses in the reel (need >= ${BAR.distinctPosesMin})`);
  if (v11) { const x = lintV11(S, { range, strict }); errors.push(...x.errors); warnings.push(...x.warnings); }   // authoring-quality rules: warnings unless strict
  return { errors, warnings, stats };
}

function lintHeadline(b, timeline, E, W) {
  const id = b.id, hw = b.headline?.words;
  if (!hw || !hw.length) { E('HEADLINE', `beat ${id}: no headline words`, id); return; }
  const H = BAR.headline;
  if (hw.length < H.minWords || hw.length > H.maxWords) E('HEADLINE', `beat ${id}: headline has ${hw.length} words (need ${H.minWords}-${H.maxWords})`, id);
  const keys = hw.filter((w) => w.key).length;
  if (keys > H.maxKeys) E('HEADLINE', `beat ${id}: ${keys} key words (max ${H.maxKeys}: one orange serif word)`, id);
  if (keys === 0) W('HEADLINE', `beat ${id}: no key word`, id);
  if (hw.filter((w) => w.br).length > H.maxLines - 1) E('HEADLINE', `beat ${id}: more than ${H.maxLines} lines`, id);
  if (hw[hw.length - 1].br) E('HEADLINE', `beat ${id}: line break after the last word`, id);
  if (hw.some((w) => typeof w.w !== 'string' || typeof w.t !== 'number')) { E('HEADLINE', `beat ${id}: every word needs {w, t}`, id); return; }
  if (hw.some((w, i) => i > 0 && w.t < hw[i - 1].t)) E('HEADLINE', `beat ${id}: word times go backwards`, id);
  if (hw[0].t > b.b) E('HEADLINE', `beat ${id}: the first word is said at ${hw[0].t}, after the beat ends (${b.b}): the headline would stay ghost grey`, id);
  if (hw[hw.length - 1].t < b.a - 2) W('HEADLINE', `beat ${id}: headline words were all said before ${b.a - 2} (stale)`, id);
  if (timeline?.caps) { const m = matchHeadline(hw, timeline.caps); if (m.err) E('HEADLINE', `beat ${id}: ${m.err}`, id); }
}

/** unique visible-change times in [r0, r1): beat starts (not the first), events, pose changes, slot landings; closer than 0.4 s count once */
export function changePoints(beats, slots, r0 = 0, r1 = Infinity) {
  const t = [];
  beats.forEach((b) => {
    if (b.a > r0 + 1e-9 && b.a < r1) t.push(b.a);
    (b.events || []).forEach((e) => t.push(e));
    (b.poseEvents || []).forEach((e) => t.push(e[0]));
  });
  slots.forEach((s) => t.push(s.t));
  t.sort((x, y) => x - y);
  const out = [];
  t.filter((x) => x >= r0 && x < r1).forEach((x) => { if (!out.length || x - out[out.length - 1] >= BAR.changeClusterS) out.push(x); });
  return out;
}
