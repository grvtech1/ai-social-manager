// UI3 step 6: the prompter's loop. The rules are in prompter.model.js; this moves the scroll box by the time that passed each frame. The box, the
// frame clock and the time are injected, so it runs under node --test. onChange(state) is called when something the screen shows changes (running,
// speed, mirror, the end), not on every frame.
import * as P from './prompter.model.js';

export function createPrompterRun({ box, raf, caf, now, reduced = false, onChange = () => {} }) {
  let p = P.prompterStart({ reduced });
  let frame = null;
  let last = 0;
  const max = () => Math.max(0, box().scrollHeight - box().clientHeight);
  const set = (next) => { const was = p; p = next; if (was.running !== p.running || was.speed !== p.speed || was.mirror !== p.mirror || was.atEnd !== p.atEnd) onChange(p); };
  const cancel = () => { if (frame !== null) { caf(frame); frame = null; } };

  function step(t) {
    frame = null;
    if (!p.running) return;
    set(P.tick(p, t - last, max()));
    last = t;
    box().scrollTop = p.pos;
    if (p.running) frame = raf(step);
  }
  function begin() {
    cancel();
    if (!p.running) return;
    last = now();
    frame = raf(step);
  }
  const put = () => { box().scrollTop = p.pos; };

  return Object.freeze({
    state: () => p,
    toggle() { set(P.toggle(p)); put(); begin(); },
    faster() { set(P.faster(p)); },
    slower() { set(P.slower(p)); },
    mirror() { set(P.toggleMirror(p)); },
    page(dir) { cancel(); set(P.pageBy(p, dir, { view: box().clientHeight, max: max() })); put(); },
    top() { cancel(); set(P.restart(p)); put(); },
    /** He scrolled by hand (or the page moved the box): follow it, but ignore the echo of our own move. */
    onScroll() { if (Math.abs(box().scrollTop - p.pos) > 1.5) set(P.scrollTo(p, box().scrollTop, max())); },
    /** Leaving the prompter (lines mode, or the page): the frame stops AND the state says paused, so it never looks running while it stands still. */
    stop() { cancel(); if (p.running) set(P.toggle(p)); },
  });
}
