// App v5 W3.2 S4: holds the Review screen's slots. Each slot is { mount(el, { detail, api, reload }) -> { cleanup, focusTarget } }.
// Every drawing cleans the slots it mounted before mounting them again; leaving the screen cleans them once.
export function slotHost(slots) {
  let live = [];
  const cleanup = () => {
    const old = live;
    live = [];
    for (const handle of old) handle?.cleanup?.();
  };
  return Object.freeze({
    mount(elFor, ctx) {
      cleanup();
      live = slots.map((slot, i) => slot.mount(elFor(i), ctx) ?? null);
    },
    cleanup,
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
