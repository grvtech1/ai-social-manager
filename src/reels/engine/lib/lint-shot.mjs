// lint-shot.mjs - the lint of a SHOT (isShotSpec in lib/shot-profile.mjs): a small rule set in place of the reel's chapter / pose / headline / pacing rules, which would all fail a
// one-beat camera shot. lintSpec calls it after the shared prelude (spec shapes, v1.3 enums, fps / duration, has beats) and passes the prelude's findings in; the result is those
// plus its own. Codes: SHOT-SIZE | SHOT-FPS | SHOT-DUR | SHOT-THEME | SHOT-SCENE | SHOT-PARAMS | SHOT-SEAT | SHOT-CONTACT | SHOT-OBJECT | SHOT-STOP, and the reel codes SPEC / ORDER / GAP / PLACEHOLDER / SCENE / EVENT for the rules
// a shot shares with a reel. Numbers: ../bar-shot.mjs. Pure apart from reading the scene file.
import fs from 'node:fs';
import { BAR, BUILTIN_SCENES } from '../bar.mjs';
import { SHOT_BAR } from '../bar-shot.mjs';
import { specFps, specDuration } from './spec.mjs';
import { matchesShotTemplate } from './shot-profile.mjs';
import { isObject } from './specpaths.mjs';
import { seatOf, lintContact } from './repair-seat.mjs';
import { lintObject } from './object-stop.mjs';
import { OBJECT_IDS } from './object-pick.mjs';

const BEAT_ID = /^[A-Za-z0-9_-]{1,64}$/;                 // the name rule of lib/lint.mjs: beat ids end up in file names
const COLOR = /^#[0-9a-fA-F]{6}$/;                        // templates/repair3d.js:83
const HERO = new RegExp(`^[A-Za-z]{1,${SHOT_BAR.heroLetters}}$`);
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };

function lintFrame(S, E) {
  const size = S.raw.size ?? SHOT_BAR.size, fps = specFps(S), dur = specDuration(S);
  if (JSON.stringify(size) !== JSON.stringify(SHOT_BAR.size)) E('SHOT-SIZE', `size ${JSON.stringify(size)}: a shot is ${SHOT_BAR.size.join('x')} (the 3D hero band assumes it)`);
  if (fps !== SHOT_BAR.fps) E('SHOT-FPS', `fps ${fps}: a shot runs at ${SHOT_BAR.fps} fps`);
  if (dur < SHOT_BAR.minDurS || dur > SHOT_BAR.maxDurS) E('SHOT-DUR', `duration ${dur} s: a shot lasts ${SHOT_BAR.minDurS}-${SHOT_BAR.maxDurS} s`);
}

function lintTiming(S, b, E) {
  const id = b.id, dur = specDuration(S), tol = 0.5 / specFps(S) + 1e-6;
  if (!((typeof id === 'string' || typeof id === 'number') && BEAT_ID.test(String(id)))) E('SPEC', `beat id ${JSON.stringify(id ?? null)} is not a safe name: an id is 1-64 characters of A-Z a-z 0-9 _ -`, typeof id === 'string' ? id : undefined);
  if (!(b.a < b.b)) E('ORDER', `beat ${id}: a (${b.a}) must be < b (${b.b})`, id);
  if (b.b - b.a < BAR.minBeatS) E('ORDER', `beat ${id} lasts ${(b.b - b.a).toFixed(2)} s (< ${BAR.minBeatS} s)`, id);
  if (Math.abs(b.a) > tol) E('GAP', `the beat starts at ${b.a}, not 0`, id);
  if (Math.abs(b.b - dur) > tol) E('GAP', `the beat ends at ${b.b}, duration is ${dur}`, id);
  if (b.theme !== 'paper') E('SHOT-THEME', `beat ${id}: theme "${b.theme}": a shot is on paper (no dark frames)`, id);
  const events = b.events ?? [];                                                                    // null = no events; anything else that is not a list is one error, never a TypeError
  if (!Array.isArray(events)) E('SPEC', `beat ${id}: events must be a list of times in seconds`, id);
  else events.forEach((t) => { if (!(t > b.a && t < b.b)) E('EVENT', `beat ${id}: event time ${t} is outside (${b.a}, ${b.b})`, id); });
}

/** the template name of the beat's scene, or null after reporting why not */
function lintScene(S, b, E) {
  const id = b.id, scenes = S.raw.scenes || {}, file = scenes[b.scene];
  const fail = (code, msg) => { E(code, `beat ${id}: ${msg}`, id); return null; };
  if (BUILTIN_SCENES.includes(b.scene)) return fail('PLACEHOLDER', 'uses the built-in placeholder scene: a shot runs a template');
  if (!file) return fail('SCENE', `unknown scene "${b.scene}" (spec.scenes has ${Object.keys(scenes).join(', ') || 'none'})`);
  if (typeof file !== 'string') return fail('SCENE', `scene "${b.scene}" must be a file path (a string), got ${JSON.stringify(file)}`);
  if (!fs.existsSync(S.rel(file))) return fail('SCENE', `scene "${b.scene}" file missing: ${file}`);
  return matchesShotTemplate(read(S.rel(file))) ?? fail('SHOT-SCENE', `scene ${file} is not the hero3d, repair3d, compare3d, gauge3d or model3d template as it ships: a shot runs a template unchanged (scene code runs in the browser)`);
}

function lintParams(S, b, tpl, E) {
  const id = b.id, p = b.params ?? {}, bad = (msg) => E('SHOT-PARAMS', `beat ${id}: ${msg}`, id);
  if (!isObject(p)) { bad('params must be an object'); return; }
  if (p.color !== undefined && !(typeof p.color === 'string' && COLOR.test(p.color))) bad(`params.color must be #RRGGBB, got ${JSON.stringify(p.color)}`);
  if (tpl === 'hero3d' && p.hero !== undefined && !(typeof p.hero === 'string' && HERO.test(p.hero))) bad(`params.hero must be 1-${SHOT_BAR.heroLetters} letters and no digits (a number on screen needs a source), got ${JSON.stringify(p.hero)}`);
  const seat = seatOf(b);
  if (tpl === 'repair3d' && !(typeof seat === 'number' && seat > b.a && seat < b.b)) bad(`repair3d needs params.seatT (or one event) strictly inside the beat (${b.a}, ${b.b}), got ${JSON.stringify(seat ?? null)}`);
  if (tpl === 'repair3d') lintContact(S, b, E);             // the contact rules (SHOT-SEAT, SHOT-CONTACT) are shared with the reel lint and the cue bridge: lib/repair-seat.mjs
  if (tpl === 'model3d' && !(typeof p.object === 'string' && OBJECT_IDS.includes(p.object))) bad(`model3d needs params.object = one of the models of assets/models-cc0 (${OBJECT_IDS.join(', ')}), got ${JSON.stringify(p.object ?? null)}`);
  if (tpl === 'model3d' && p.bg !== undefined && p.bg !== 'paper' && p.bg !== 'white' && p.bg !== 'none') bad(`params.bg must be "paper", "white" or "none", got ${JSON.stringify(p.bg)}`);
  if (tpl === 'compare3d' || tpl === 'gauge3d') lintObject(S, b, tpl, E);          // value + unit + source, and the stop (SHOT-OBJECT, SHOT-STOP): lib/object-stop.mjs
}

/** S is a shot; prelude = { errors, warnings, stats } found so far. -> { errors, warnings, stats } with the shot findings added and stats.profile 'shot' (new objects) */
export function lintShot(S, { errors, warnings, stats }) {
  const found = [], E = (code, msg, beat) => { found.push({ code, msg, ...(beat ? { beat } : {}) }); };
  const [b] = S.raw.beats;
  lintFrame(S, E);
  lintTiming(S, b, E);
  const tpl = lintScene(S, b, E);
  if (tpl) lintParams(S, b, tpl, E);
  return { errors: [...errors, ...found], warnings: [...warnings], stats: { ...stats, beats: 1, profile: 'shot' } };
}
