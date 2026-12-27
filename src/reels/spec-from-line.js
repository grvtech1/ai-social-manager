// P1D D7: one script line -> a one-shot 3D spec for the reel engine. Pure: nothing is read or written here (write-spec.js writes it).
//   specFromLine({ line: { lineId, narration }, timing: { seconds }, brand?: { color }, action?: 'repair', seatT?: seconds }) -> deeply frozen { spec, files }
//   spec   the engine spec (src/reels/engine-spec.js): one beat that is the whole shot, a lit 3D word in the hero band
//   files  [{ to, template }]: what write-spec.js puts in the folder; `template` is a name from the engine's own templates, never text
// The words of the line reach the engine only as data (params.hero: one short Latin word in capitals), never as code or as a path. The word is a name
// the line writes as one (what-to-show.js titleWord); a line with none is refused. `word` = the word an earlier preview of this shot showed, which is kept.
// `action: 'object'` with `model` = an id of the engine's object list makes the model3d scene: that one real object on paper, no 3D word.
// `action: 'repair'` (explicit, never guessed from the words) makes the repair3d scene instead: one part slides onto a support and latches. It draws no word.
// `action: 'gauge' | 'compare'` (P10 E1) makes the kit's gauge3d / compare3d scene from `object`, what src/reels/object-input.js proved (`crop` = { key, marks: { a, b } } for compare, `key` = 8 hex letters naming the object: the
// parts, 0..1, of the page crop where the two numbers stand). Only the words the scene draws go into the spec, never the proof. Its stop time is moved onto the frame grid, after the motion
// and early enough for the hold (the engine lint SHOT-STOP says the same). The crop file itself is not here: write-spec.js writes it.
// Its contact time `seatT` (absolute, seconds) is written ON the 30 fps frame grid, on a frame that is rendered and early enough for the latch to close (the engine lint SHOT-SEAT): the sound
// receipt puts the cue on round(seat * fps) and the picture draws the contact on ceil(seat * fps), which agree only on the grid. Default: 60 % of the shot.
import { invalid } from '../core/errors.js';
import { OBJECT_IDS } from './engine/lib/object-pick.mjs';
import { TITLE_MAX, titleWord } from './what-to-show.js';

export const NO_WORD = 'This line has no word for a 3D title.';
const KEPT_WORD = new RegExp(`^[A-Z]{1,${TITLE_MAX}}$`);
const FPS = 30;
const SCENE = 'shot';
const SCENE_FILE = `scenes/${SCENE}.js`;
const REPAIR_SCENE_FILE = 'scenes/repair.js'; // its own file: both choices of a line share one folder, and a job that is retried must still find its own scene
const TEMPLATE = 'hero3d.js';
const REPAIR_TEMPLATE = 'repair3d.js';
const REPAIR_SEAT_SHARE = 0.6;
// The frames the repair needs after the contact to close its latch (repair3d.js LATCH_S 0.2 s at 30 fps): the engine lint SHOT-SEAT refuses a later contact.
// test/spec-from-line.test.js pins this number against the engine copy (latchFrames), so a change of the template cannot pass unseen.
export const REPAIR_LATCH_FRAMES = 6;
const DEFAULT_COLOR = '#FF6B35';
const OBJECT_SCENE_FILE = 'scenes/object.js'; // its own file, as the repair's
const MODEL_TEMPLATE = 'model3d.js';
// The motion and the hold of the kit's gauge3d.js / compare3d.js (their MOVE_S and HOLD_S); test/spec-from-line-object.test.js pins them against the engine copy once it has the templates.
export const OBJECT_MOVE_S = 1.1;
export const OBJECT_HOLD_S = 1;
export const OBJECT_MIN_SECONDS = 2.5; // the motion, the hold and a moment to read: a shorter line is refused, never made longer (its picture would not be as long as its words)
const OBJECT_TEMPLATES = Object.freeze({ gauge: 'gauge3d.js', compare: 'compare3d.js' });
const CROP_KEY_NAME = /^[0-9a-f]{8}$/; // the crop file is named for its object, so a job that is retried still finds its own picture
const CROP_KEY = 'page';
const NAME = /^[\w-]{1,64}$/;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
export const SHOT_SECONDS = Object.freeze({ min: 1, max: 15 }); // a one-line preview stays small: 15 s is two engine windows

const deepFreeze = (v) => {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    Object.values(v).forEach(deepFreeze);
  }
  return v;
};

const seconds = (value, least = SHOT_SECONDS.min) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw invalid('This line has no length yet, so a 3D shot cannot be made for it.');
  if (value > SHOT_SECONDS.max) throw invalid(`This line is too long for a 3D shot (more than ${SHOT_SECONDS.max} seconds).`);
  return Math.max(least, Math.round(value * FPS) / FPS);
};

const color = (brand) => {
  if (brand?.color === undefined) return DEFAULT_COLOR;
  if (typeof brand.color !== 'string' || !HEX_COLOR.test(brand.color)) throw invalid('The brand colour must look like #1A2B3C.');
  return brand.color.toUpperCase();
};

/** The word in 3D letters: the one asked for (an earlier preview's), else the name the line writes. */
function heroWord(narration, kept) {
  if (kept !== undefined && !(typeof kept === 'string' && KEPT_WORD.test(kept))) throw invalid('That line cannot be made as a 3D shot.');
  const word = kept ?? titleWord(narration);
  if (!word) throw invalid(NO_WORD);
  return word;
}

/** The contact time on the frame grid: the frame nearest to `asked` (or 60 % of the shot), after the first frame and early enough for the latch to close before the last. */
function seatTime(asked, duration) {
  if (asked !== undefined && !(typeof asked === 'number' && Number.isFinite(asked))) throw invalid('The contact time must be a number of seconds.');
  const frames = Math.round(duration * FPS);
  const frame = Math.round((asked ?? duration * REPAIR_SEAT_SHARE) * FPS);
  return Math.min(Math.max(frame, 1), frames - 1 - REPAIR_LATCH_FRAMES) / FPS;
}

/** The stop on the frame grid: the frame nearest to `asked`, after the motion and with the hold's frames after it. */
function stopTime(asked, duration) {
  const frame = Math.round(asked * FPS);
  const first = Math.ceil(OBJECT_MOVE_S * FPS - 1e-6);
  const last = Math.round(duration * FPS) - 1 - Math.ceil(OBJECT_HOLD_S * FPS - 1e-6);
  return Math.min(Math.max(frame, first), last) / FPS;
}

const cropFile = (crop) => `crops/${crop?.key}.png`; // a bad crop is refused by objectParams, which runs before the spec is used
const NO_OBJECT = 'This 3D shot has no checked number to show.';
const markOk = (m) => Array.isArray(m) && m.length === 4 && m.every(Number.isFinite) && m[0] >= 0 && m[1] >= 0 && m[2] > 0 && m[3] > 0 && m[0] + m[2] <= 1 + 1e-6 && m[1] + m[3] <= 1 + 1e-6;
const said = ({ label, value, text }) => ({ label, value, text });

/** The params of a gauge or a comparison: what the scene draws, from a proven object (and for a comparison the marks on the crop). */
function objectParams(action, object, crop, stopT) {
  if (object?.type !== action) throw invalid(NO_OBJECT);
  const common = { unit: object.unit, source: object.source, sourceId: object.sourceId, stopT };
  if (action === 'gauge') {
    return { label: object.label, value: object.value, text: object.text, ...common, range: [...object.range], ...(object.start ? { start: { value: object.start.value, text: object.start.text } } : {}) };
  }
  if (!CROP_KEY_NAME.test(crop?.key) || !markOk(crop?.marks?.a) || !markOk(crop?.marks?.b)) throw invalid('The two numbers could not be found on the page picture.');
  return { ...common, a: said(object.a), b: said(object.b), shot: CROP_KEY, marks: { a: [...crop.marks.a], b: [...crop.marks.b] } };
}

/** The one beat that is the whole shot: the lit word (default), the repair (its contact time, as the beat's param and its one event) or one real object. */
function beatOf({ action, narration, brand, duration, seatT, object, crop, model, word }) {
  if (action === 'object') {
    if (!OBJECT_IDS.includes(model)) throw invalid('This line has no 3D object to show.');
    return { id: 'b1', a: 0, b: duration, scene: SCENE, theme: 'paper', params: { object: model, bg: 'paper' } };
  }
  const base = { id: 'b1', a: 0, b: duration, scene: SCENE, theme: 'paper', hero: true };
  if (action && Object.hasOwn(OBJECT_TEMPLATES, action)) {
    const stopT = stopTime(object?.stopT, duration);
    return { ...base, params: { ...objectParams(action, object, crop, stopT), color: color(brand) }, events: [stopT] };
  }
  if (action !== 'repair') return { ...base, params: { hero: heroWord(narration, word), color: color(brand) } };
  const seat = seatTime(seatT, duration);
  return { ...base, params: { color: color(brand), seatT: seat }, events: [seat] };
}

export function specFromLine(given) {
  const { line, timing, brand, action, seatT, object, crop, model, word } = given ?? {};
  if (!line || typeof line.lineId !== 'string' || !NAME.test(line.lineId)) throw invalid('That line cannot be made as a 3D shot.');
  if (typeof line.narration !== 'string' || !line.narration.trim()) throw invalid('This line has no words, so a 3D shot cannot be made for it.');
  const isObject = typeof action === 'string' && Object.hasOwn(OBJECT_TEMPLATES, action);
  if (action !== undefined && action !== 'repair' && action !== 'object' && !isObject) throw invalid('That action is not one a 3D shot can have.');
  if (isObject && !(timing?.seconds >= OBJECT_MIN_SECONDS)) throw invalid(`This line is too short for a gauge or a comparison (it needs at least ${OBJECT_MIN_SECONDS} seconds).`);
  const duration = seconds(timing?.seconds);
  const own = action === 'repair' ? { sceneFile: REPAIR_SCENE_FILE, template: REPAIR_TEMPLATE }
    : action === 'object' ? { sceneFile: OBJECT_SCENE_FILE, template: MODEL_TEMPLATE } : { sceneFile: SCENE_FILE, template: TEMPLATE };
  const { sceneFile, template } = isObject ? { sceneFile: `scenes/${action}.js`, template: OBJECT_TEMPLATES[action] } : own;
  const spec = {
    version: 1,
    title: `Shot ${line.lineId}`,
    fps: FPS,
    duration,
    size: [1080, 1920],
    scenes: { [SCENE]: sceneFile },
    ...(action === 'compare' ? { assets: { [CROP_KEY]: cropFile(crop) } } : {}),
    beats: [beatOf({ action, narration: line.narration, brand, duration, seatT, object, crop, model, word })],
  };
  return deepFreeze({ spec, files: [{ to: sceneFile, template }, ...(action === 'compare' ? [{ to: cropFile(crop), crop: true }] : [])] });
}
