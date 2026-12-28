// The live side of the effects panel: the engine (loaded on the first need), the plan of what the video will draw and the
// stage that draws it over the player. Browser only.
import { FPS, previewPlan } from './fx.plan.model.js';
import { CANDIDATE } from './fx.library.model.js';
import { loadEngine } from './fx.engine.js';
import { behindFrames, createStage } from './fx.stage.js';
import { AS_FILMED, boxInPlace } from './his.stage.js';
import { FX } from '../../strings/en.effects.js';

const PHONE = '(max-width: 640px)';

export function createLive({ host, video, signal, win = globalThis, load = loadEngine, onReady, onFail, onTrouble, outline, onFound = () => {} }) {
  let engine = null;
  let loading = false;
  let failed = false;
  let stage = null;
  let plan = null;
  let notes = []; // the planner's, about the draft itself (never about a library effect being tried)

  let shown = null; // what show() was last given
  let known = {}; // his outline in the picture of a still: { [effect and its words]: boxes }

  const keyFor = (effects, id) => {
    const anchor = effects.find((e) => e.id === id)?.anchor;
    return `${id} ${anchor?.takeId} ${anchor?.firstWord} ${anchor?.lastWord}`;
  };
  const outlinesFor = (effects) => Object.fromEntries(effects.filter((e) => known[keyFor(effects, e.id)]).map((e) => [e.id, known[keyFor(effects, e.id)]]));
  const partWith = (id) => plan.parts.find((p) => p.id.split('+').includes(id));
  /** Boxes of the take's picture, where the video has them on that frame. */
  const placedAt = (boxes, frame) => {
    const zoom = plan.clip.zooms.find((r) => frame >= r.startFrame && frame < r.startFrame + r.frames)?.scale;
    return boxes.map((box) => boxInPlace(box, plan.place ?? AS_FILMED, zoom));
  };

  /** "Play it" for a thing behind him: his outline in that one picture is asked for, and only then is it drawn. */
  async function standBehind(id) {
    const part = partWith(id);
    const { picture } = behindFrames(part);
    const key = keyFor(shown.effects, part.behindId);
    const asked = stage.say(FX.finding, id);
    let found;
    try {
      found = await outline(shown.input.doc.takeId, plan.map.takeAt((picture + 0.5) / FPS));
    } catch {
      if (stage.current(asked)) stage.say(FX.later, id);
      return;
    }
    if (!stage.current(asked)) return;
    known = { ...known, [key]: placedAt(found.boxes, picture) };
    api.show(shown.input, shown.effects, { pages: shown.pages }); // laid out round his head
    onFound();
    const now = partWith(id);
    if (!now?.inputs.him) { stage.quiet(); return; } // it does not fit round his head: the panel says why
    if ((await stage.still(now, id, { image: found.image, ...behindFrames(now) })) === false) stage.say(FX.later, id);
  }

  function ensure() {
    if (engine || loading || failed) return;
    loading = true;
    load().then((got) => { engine = got; loading = false; if (!signal.aborted) onReady(); })
      .catch(() => { loading = false; failed = true; if (!signal.aborted) onFail(); });
  }

  /** Plays the part that holds `id` round and round; a join on a phone and a part with him are shown as one still. */
  function start(id) {
    const part = partWith(id);
    if (!part || stage.trouble()) return; // no live picture: his plain video is not played round for nothing
    // a card he only points at asks for no picture of him
    if (part.inputs.him) { if (id !== CANDIDATE) standBehind(id); return; }
    if (part.hook === 'over' && win.matchMedia?.(PHONE).matches) stage.still(part, id); else stage.loop(id);
  }

  const api = Object.freeze({
    ensure,
    engine: () => engine,
    failed: () => failed,
    retry: () => { failed = false; ensure(); },
    notes: () => notes,
    looping: () => stage?.looping() ?? null,
    /** His place with what is shown now: a stamp that is only tried brings him down too. */
    place: () => plan?.place ?? null,
    trouble: () => stage?.trouble() ?? '',
    /** True when "Play it" shows one still instead: a join on a phone. */
    oneStill: (id) => Boolean(win.matchMedia?.(PHONE).matches && plan?.parts.some((p) => p.hook === 'over' && p.id.split('+').includes(id))),
    /** True when the effect stands behind him: the live picture shows it on one still. */
    rough: (id) => Boolean(plan?.parts.some((p) => p.inputs.him && p.id.split('+').includes(id))),
    stopLoop: (opts) => stage?.stopLoop(opts),
    aim: (point, onMove) => stage?.aim(point, onMove),
    /**
     * Draws the draft's effects (`tried`: a library effect on top, under CANDIDATE, or the list one press adds, played while he points at it).
     * `loopId`: an effect to play round and round from now.
     */
    show(input, effects, { tried = null, loopId = null, pages }) {
      stage ??= createStage({ host, video, engine, signal, win, onTrouble });
      shown = { input, effects, pages };
      const all = tried ? [...effects, ...[tried].flat()] : effects;
      plan = previewPlan(engine, { ...input, outlines: outlinesFor(all) }, all);
      if (!tried) notes = plan.notes;
      stage.show(plan, pages);
      const id = tried ? CANDIDATE : loopId;
      if (id && stage.looping() !== id) start(id);
      else if (!tried && stage.looping() === CANDIDATE) stage.stopLoop();
    },
  });
  return api;
}
