// UI3 step 9: the router reuses one view element for every page, so a reply that arrives after he left a page must not draw it over the next one.
// `whileAlive(signal, fn)` is fn that does nothing once the page's signal is aborted (its paint, its dialogs, its status).

/** @param {AbortSignal} signal  @param {(...args: any[]) => any} fn */
export const whileAlive = (signal, fn) => (...args) => (signal.aborted ? undefined : fn(...args));
