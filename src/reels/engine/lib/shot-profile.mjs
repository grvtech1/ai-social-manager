// shot-profile.mjs - what a SHOT is: the app's one-beat b-roll (the hero3d / repair3d / compare3d / gauge3d / model3d template on paper). isShotSpec() recognises it by structure (no marker, no app change),
// shotPageFields() gives the page the chapter and headline a reel would have supplied, matchesShotTemplate() is the scene rule (a quality rule of the shot lint, not a security control: scene code is untrusted for every reel, see README "Isolation"), renderProfile() is render.mjs' one decision.
// page/ is not edited (any change under page/ moves every reel's window keys): the page needs one chapter and one headline per beat, so pageSpec adds empty ones for a shot,
// and SHOT_HIDE hides the presenter, headline, tracker and strip. Pure: nothing here mutates its input. The rules are lib/lint-shot.mjs, the numbers ../bar-shot.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { SHOT_BAR } from '../bar-shot.mjs';
import { TEMPLATE_DIR } from './templates.mjs';
import { isObject } from './specpaths.mjs';

export const SHOT_HIDE = SHOT_BAR.hide;                // what withSession hides on screen for a shot
const REEL_BEAT_FIELDS = ['headline', 'pose', 'poseEvents', 'chips'];
const SHOT_TEMPLATES = ['hero3d', 'repair3d', 'compare3d', 'gauge3d', 'model3d'];
const AS_REEL = ['v1', 'v2'];                           // lint.profile v1 / v2 = "judge this as a reel": the escape hatch
const empty = (v) => v == null || (Array.isArray(v) && v.length === 0);

/** true for the app's one-beat shot: exactly one beat without headline / pose / poseEvents / chips, no chapters / counter / tracker / timeline / audio / mouth.vo, no lint.profile v1 / v2.
 *  A reel that lints clean always has chapters, a headline and a pose on every beat (lib/lint.mjs CHAPTER, HEADLINE, POSE), so none can match. */
export function isShotSpec(raw) {
  if (!isObject(raw) || !Array.isArray(raw.beats) || raw.beats.length !== 1 || !isObject(raw.beats[0])) return false;
  const [beat] = raw.beats;
  return REEL_BEAT_FIELDS.every((k) => beat[k] === undefined)
    && empty(raw.chapters) && empty(raw.counter)
    && raw.tracker == null && raw.timeline == null && raw.audio == null && raw.mouth?.vo == null
    && !AS_REEL.includes(raw.lint?.profile);
}

/** what the page reads from a reel's chapters and headline, for a shot: one chapter over the whole duration with an empty label, and an empty headline. New objects on every call */
export const shotPageFields = (duration) => ({ chapters: [{ id: 'shot', a: 0, b: duration, label: '' }], headline: { words: [] } });

// line ends and the beat id are the only things that may differ from the template file: lib/templates.mjs writes the beat id into the first `id: '...'`
const norm = (s) => s.replace(/\r\n/g, '\n').replace(/id: '[A-Za-z0-9_-]{1,64}'/, "id: ''");

/** the name in SHOT_TEMPLATES when `text` IS that template (any line ends, any beat id), else null. The scene rule of a shot, checked in the lint only (a quality rule, not a security control: README "Isolation") */
export function matchesShotTemplate(text) {
  if (typeof text !== 'string') return null;
  const want = norm(text);
  return SHOT_TEMPLATES.find((name) => norm(fs.readFileSync(path.join(TEMPLATE_DIR, `${name}.js`), 'utf8')) === want) ?? null;
}

/** render.mjs' one decision for this spec: the gate profile and the page's hide list (a reel: none, as always) */
export const renderProfile = (raw) => (isShotSpec(raw) ? { profile: 'shot', hide: SHOT_HIDE } : { profile: null, hide: '' });
