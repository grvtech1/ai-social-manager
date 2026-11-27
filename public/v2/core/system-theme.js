// Wires the OS colour-scheme preference to the app when the user picks "auto".
// Pure: takes its dependencies as parameters so unit tests can pass stubs
// without touching the real matchMedia API.

/**
 * Registers a listener on `mq` (a MediaQueryList for
 * `(prefers-color-scheme: dark)`). When the OS switches preference, `onChange`
 * is called with `true` (dark) or `false` (light). The CSS @media rule in
 * tokens.css already updates the visual theme live; this listener lets any
 * JS-driven component (canvas, chart, server-side render) react too.
 *
 * @param {MediaQueryList} mq
 * @param {function(boolean): void} onChange
 * @returns {function(): void} call to remove the listener
 */
export function setupSystemThemeListener(mq, onChange) {
  function handler(e) {
    onChange(e.matches);
  }
  mq.addEventListener('change', handler);
  return () => mq.removeEventListener('change', handler);
}
