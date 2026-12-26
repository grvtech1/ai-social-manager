// The presses and keys of "Change the slides", handed to the flow (arrange.flow.js); nothing is sent from here. A press picks a print, the arrow keys, Home and
// End pick the next one (the focus goes along), and the four buttons act on the picked one. A button that cannot act still answers: the flow says why.
import { slideKey } from './picture.model.js';

const KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);
const TOOLS = new Set(['earlier', 'later', 'copy', 'out']);

/**
 * `flow` = arrange.flow.js; `total()` = how many slides there are; `line(i)` = put the AI's other line `i` on the cover (line.flow.js); `dropped()` = this click
 * only ends a drag (arrange.drag.js), it picks nothing.
 */
export function wireArrange({ view, flow, total, line = () => {}, dropped = () => false, signal }) {
  const focusPicked = () => view.querySelector('.pic-pr[aria-selected="true"]')?.focus({ preventScroll: true });

  view.addEventListener('click', (ev) => {
    const tool = ev.target.closest?.('[data-arr]');
    if (tool && TOOLS.has(tool.dataset.arr)) { flow[tool.dataset.arr](); return; }
    const other = ev.target.closest?.('[data-line]');
    if (other) { if (other.getAttribute('aria-disabled') !== 'true') line(Number(other.dataset.line)); return; }
    const print = ev.target.closest?.('[data-pr]');
    if (!print || dropped()) return;
    flow.pick(Number(print.dataset.pr));
    focusPicked();
  }, { signal });

  view.addEventListener('keydown', (ev) => {
    if (!KEYS.has(ev.key) || ev.altKey || ev.ctrlKey || ev.metaKey || !ev.target.closest?.('[data-pr]')) return;
    ev.preventDefault();
    flow.pick(slideKey(flow.state().at, ev.key, total()));
    focusPicked();
  }, { signal });
}
