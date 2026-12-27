// App v5 Settings on a phone: an open section fills the page, so the Back button of the phone goes to the list of sections, not out of Settings. Opening a
// section from the list adds one step to the browser's history with the same address; Back takes that step away. Where the list stands beside the section (a
// wide window) nothing is added. Coming back to Settings from a page that a section led to opens that section again. Browser only.
import { GROUP_IDS } from './settings.model.js';

const NARROW = '(max-width: 640px)'; // the same line as css/settings.css, where the open section hides the list
const isNarrow = (win) => Boolean(win?.matchMedia?.(NARROW)?.matches);
const sheetOf = (state) => (GROUP_IDS.includes(state?.set) ? state.set : null);

/** The target of the address, or the section that was open when he left this step of the history. */
export function withSheet(target, win) {
  const group = target.group === null && isNarrow(win) ? sheetOf(win.history?.state) : null;
  return group ? { ...target, group } : target;
}

/** opened(from, to): a section was opened. back(): "All settings" was pressed; true = the browser goes back and onBack does the rest. onBack(id) = open this section, or the list (null); false = he stays. */
export function mountSheetHistory({ win, onBack }) {
  const address = win?.location?.hash;
  const popped = (ev) => {
    if (win.location.hash !== address) return; // he left Settings: the router does that
    const to = sheetOf(ev.state);
    if (onBack(to) === false) win.history.forward();
  };
  win?.addEventListener?.('popstate', popped);
  return {
    opened(from, to) { if (from === null && to !== null && isNarrow(win) && sheetOf(win.history?.state) !== to) win.history?.pushState?.({ set: to }, ''); },
    back() { if (!isNarrow(win) || !sheetOf(win.history?.state)) return false; win.history.back(); return true; },
    destroy() { win?.removeEventListener?.('popstate', popped); },
  };
}
