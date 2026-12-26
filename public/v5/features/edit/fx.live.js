// The live side of the effects panel: the engine (loaded on the first need), the plan of what the video will draw and the
// stage that draws it over the player. Browser only.
import { previewPlan } from './fx.plan.model.js';
import { CANDIDATE } from './fx.library.model.js';
import { loadEngine } from './fx.engine.js';
import { createStage } from './fx.stage.js';

const PHONE = '(max-width: 640px)';

export function createLive({ host, video, signal, win = globalThis, load = loadEngine, onReady, onFail, onTrouble }) {
  let engine = null;
  let loading = false;
  let failed = false;
  let stage = null;
  let plan = null;
  let notes = []; // the planner's, about the draft itself (never about a library effect being tried)

  function ensure() {
    if (engine || loading || failed) return;
    loading = true;
    load().then((got) => { engine = got; loading = false; if (!signal.aborted) onReady(); })
      .catch(() => { loading = false; failed = true; if (!signal.aborted) onFail(); });
  }

  /** Plays the part that holds `id` round and round; a join on a phone and a part with him are shown as one still. */
  function start(id) {
    const part = plan.parts.find((p) => p.id.split('+').includes(id));
    if (!part || stage.trouble()) return; // no live picture: his plain video is not played round for nothing
    // behind him there is no true cut-out before the video is made: one still, never a moving rough shape
    if (part.inputs.him || (part.hook === 'over' && win.matchMedia?.(PHONE).matches)) stage.still(part, id); else stage.loop(id);
  }

  return Object.freeze({
    ensure,
    engine: () => engine,
    failed: () => failed,
    retry: () => { failed = false; ensure(); },
    notes: () => notes,
    looping: () => stage?.looping() ?? null,
    trouble: () => stage?.trouble() ?? '',
    /** True when "Play it" shows one still instead: a join on a phone. */
    oneStill: (id) => Boolean(win.matchMedia?.(PHONE).matches && plan?.parts.some((p) => p.hook === 'over' && p.id.split('+').includes(id))),
    /** True when the effect stands behind him: the live picture only roughs out his shape. */
    rough: (id) => Boolean(plan?.parts.some((p) => p.inputs.him && p.id.split('+').includes(id))),
    stopLoop: (opts) => stage?.stopLoop(opts),
    aim: (point, onMove) => stage?.aim(point, onMove),
    /**
     * Draws the draft's effects (`tried`: a library effect on top, under CANDIDATE, played while he points at it).
     * `loopId`: an effect to play round and round from now.
     */
    show(input, effects, { tried = null, loopId = null, pages }) {
      stage ??= createStage({ host, video, engine, signal, win, onTrouble });
      plan = previewPlan(engine, input, tried ? [...effects, tried] : effects);
      if (!tried) notes = plan.notes;
      stage.show(plan, pages);
      const id = tried ? CANDIDATE : loopId;
      if (id && stage.looping() !== id) start(id);
      else if (!tried && stage.looping() === CANDIDATE) stage.stopLoop();
    },
  });
}
