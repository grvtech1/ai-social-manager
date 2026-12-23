// P1D D7: one script line -> a one-shot 3D spec for the reel engine. Pure: nothing is read or written here (write-spec.js writes it).
//   specFromLine({ line: { lineId, narration }, timing: { seconds }, brand?: { color }, action?: 'repair', seatT?: seconds }) -> deeply frozen { spec, files }
//   spec   the engine spec (src/reels/engine-spec.js): one beat that is the whole shot, a lit 3D word in the hero band
//   files  [{ to, template }]: what write-spec.js puts in the folder; `template` is a name from the engine's own templates, never text
// The words of the line reach the engine only as data (params.hero: one short Latin word in capitals), never as code or as a path.
// `action: 'repair'` (explicit, never guessed from the words) makes the repair3d scene instead: one part slides onto a support and latches. It draws no word.
// Its contact time `seatT` (absolute, seconds) is written ON the 30 fps frame grid, on a frame that is rendered and early enough for the latch to close (the engine lint SHOT-SEAT): the sound
// receipt puts the cue on round(seat * fps) and the picture draws the contact on ceil(seat * fps), which agree only on the grid. Default: 60 % of the shot.
import { invalid } from '../core/errors.js';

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
const HERO_MAX = 8;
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

const seconds = (value) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw invalid('This line has no length yet, so a 3D shot cannot be made for it.');
  if (value > SHOT_SECONDS.max) throw invalid(`This line is too long for a 3D shot (more than ${SHOT_SECONDS.max} seconds).`);
  return Math.max(SHOT_SECONDS.min, Math.round(value * FPS) / FPS);
};

const color = (brand) => {
  if (brand?.color === undefined) return DEFAULT_COLOR;
  if (typeof brand.color !== 'string' || !HEX_COLOR.test(brand.color)) throw invalid('The brand colour must look like #1A2B3C.');
  return brand.color.toUpperCase();
};

/** The longest Latin word of the line that fits in HERO_MAX letters (the first of equals), in capitals; a word is never cut; "AI" when none fits. */
const heroWord = (narration) => {
  const words = (narration.match(/[A-Za-z]{2,}/g) ?? []).filter((w) => w.length <= HERO_MAX);
  const longest = words.reduce((best, w) => (w.length > best.length ? w : best), '');
  return (longest || 'AI').toUpperCase();
};

/** The contact time on the frame grid: the frame nearest to `asked` (or 60 % of the shot), after the first frame and early enough for the latch to close before the last. */
function seatTime(asked, duration) {
  if (asked !== undefined && !(typeof asked === 'number' && Number.isFinite(asked))) throw invalid('The contact time must be a number of seconds.');
  const frames = Math.round(duration * FPS);
  const frame = Math.round((asked ?? duration * REPAIR_SEAT_SHARE) * FPS);
  return Math.min(Math.max(frame, 1), frames - 1 - REPAIR_LATCH_FRAMES) / FPS;
}

/** The one beat that is the whole shot: the lit word (default) or the repair (its contact time, as the beat's param and its one event). */
function beatOf({ action, narration, brand, duration, seatT }) {
  const base = { id: 'b1', a: 0, b: duration, scene: SCENE, theme: 'paper', hero: true };
  if (action !== 'repair') return { ...base, params: { hero: heroWord(narration), color: color(brand) } };
  const seat = seatTime(seatT, duration);
  return { ...base, params: { color: color(brand), seatT: seat }, events: [seat] };
}

export function specFromLine(given) {
  const { line, timing, brand, action, seatT } = given ?? {};
  if (!line || typeof line.lineId !== 'string' || !NAME.test(line.lineId)) throw invalid('That line cannot be made as a 3D shot.');
  if (typeof line.narration !== 'string' || !line.narration.trim()) throw invalid('This line has no words, so a 3D shot cannot be made for it.');
  if (action !== undefined && action !== 'repair') throw invalid('That action is not one a 3D shot can have.');
  const duration = seconds(timing?.seconds);
  const sceneFile = action === 'repair' ? REPAIR_SCENE_FILE : SCENE_FILE;
  const spec = {
    version: 1,
    title: `Shot ${line.lineId}`,
    fps: FPS,
    duration,
    size: [1080, 1920],
    scenes: { [SCENE]: sceneFile },
    beats: [beatOf({ action, narration: line.narration, brand, duration, seatT })],
  };
  return deepFreeze({ spec, files: [{ to: sceneFile, template: action === 'repair' ? REPAIR_TEMPLATE : TEMPLATE }] });
}
