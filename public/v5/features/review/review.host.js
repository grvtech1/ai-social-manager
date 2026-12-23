// App v5 W3.2 S4: holds the Review screen's slots. Each slot is { mount(el, { detail, api, reload, memo }) -> { cleanup, focusTarget } }.
// Every drawing cleans the slots it mounted before mounting them again; leaving the screen cleans them once. A layout with no
// place for a slot (approved, posts, not ready) does not mount it. memo = { get, set }: one value per slot that lives as long
// as this host (one visit to the page), so a slot can keep what he did across redraws and lose it when he leaves.
export function slotHost(slots) {
  let live = [];
  let memory = slots.map(() => undefined);
  const memoOf = (i) => Object.freeze({
    get: () => memory[i],
    set: (value) => { memory = memory.map((old, j) => (j === i ? value : old)); },
  });
  const cleanup = () => {
    const old = live;
    live = [];
    for (const handle of old) handle?.cleanup?.();
  };
  return Object.freeze({
    mount(elFor, ctx) {
      cleanup();
      slots.forEach((slot, i) => {
        const el = elFor(i);
        if (!el) return;
        // Kept one by one, so a slot that throws leaves the ones before it reachable by cleanup.
        live = [...live, slot.mount(el, { ...ctx, memo: memoOf(i) }) ?? null];
      });
    },
    cleanup,
    /** Takes a sentence that is over off every slot that shows it. */
    unsay(sentence) {
      for (const handle of live) handle?.unsay?.(sentence);
    },
    /** The first slot's first open box, or null (the screen then uses its own first check). */
    focusTarget() {
      for (const handle of live) {
        const target = handle?.focusTarget?.();
        if (target) return target;
      }
      return null;
    },
  });
}
