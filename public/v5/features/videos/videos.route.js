// App v5: Videos. The whole board (4 columns, See all / Show fewer, the search of the top bar, Try again) and "Your looks" below it, both
// from the Home they used to be on. The videos are the shared v2 app data: the same numbers Home and v2 show. Browser only.
import { getAppData } from '../../../v2/core/store.js';
import { shellState } from '../../core/shell-state.js';
import { html } from '../../core/html.js';
import { createRedraw } from '../../core/redraw.js';
import { icon } from '../../ui/icons.js';
import { LOOKS } from '../home/home.model.js';
import { buildBoard } from '../home/board.model.js';
import { looksView, boardView, boardErrorView, boardLoadingView } from '../home/home.view.js';

const ROWS = 3; // rows a column shows before See all

/** The board's markup for the shared data's state. */
function boardMarkup({ snapshot, status, error }, expanded, search) {
  if (!snapshot) return status === 'error' ? boardErrorView(error ?? '') : boardLoadingView();
  const board = buildBoard(snapshot.videos, { limit: Infinity, search });
  const columns = board.columns.map((c) => (expanded.includes(c.key) ? c : Object.freeze({ ...c, rows: c.rows.slice(0, ROWS), hidden: Math.max(0, c.count - ROWS) })));
  return boardView(Object.freeze({ ...board, columns }), { expanded, search });
}

export async function mount(view) {
  view.innerHTML = String(html`<div class="wrap videos-page"><div id="board-slot"></div>${looksView(LOOKS)}</div>`);
  const slot = view.querySelector('#board-slot');
  const appData = getAppData();
  let expanded = [];
  const draw = createRedraw(slot, document); // writes only a changed board and keeps focus on the same button
  const drawBoard = () => draw(String(boardMarkup(appData.store.get(), expanded, shellState.get().search)));

  slot.addEventListener('click', (ev) => {
    const key = ev.target.closest('[data-more]')?.dataset.more;
    if (key) {
      expanded = expanded.includes(key) ? expanded.filter((k) => k !== key) : [...expanded, key];
      drawBoard();
    }
    if (ev.target.closest('[data-retry]')) appData.load({ force: true });
  });
  // A cover whose file is gone shows the plain placeholder instead of a broken picture.
  slot.addEventListener('error', (ev) => {
    const frame = ev.target.tagName === 'IMG' ? ev.target.parentElement : null;
    if (!frame) return;
    frame.classList.add('sc');
    frame.innerHTML = String(icon('film'));
  }, true);
  const stopData = appData.store.subscribe(drawBoard);
  const stopSearch = shellState.subscribe((next, prev) => { if (next.search !== prev.search) drawBoard(); });
  const stopJobs = appData.start();
  drawBoard();

  view.removeAttribute('aria-busy');
  return () => {
    stopData();
    stopSearch();
    stopJobs();
  };
}
