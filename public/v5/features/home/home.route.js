// App v5 P1A: Home. The preflight band, the prompt (POST /api/topics then /produce), the 6 looks and the 4-column board from the
// shared v2 app data (one snapshot of videos: the same numbers v2 Today shows). Browser only.
import { api } from '../../../v2/core/dom.js';
import { getAppData } from '../../../v2/core/store.js';
import { shellState } from '../../core/shell-state.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { LOOKS, preflightRows, checkTopic, isSubmitKey } from './home.model.js';
import { buildBoard } from './board.model.js';
import { bandView, promptView, looksView, boardView, boardErrorView } from './home.view.js';
import { loadPreflight, startVideo } from './home.api.js';
import { loadResults } from '../results/results.api.js';
import { nextStep } from './next.model.js';
import { nextView, numbersView } from './block.view.js';
import { icon } from '../../ui/icons.js';
import { createRedraw } from '../../core/redraw.js';

const H = STRINGS.home;
const made = new Map(); // title -> topic id whose start failed (see startVideo)

export async function mount(view) {
  view.innerHTML = '<div class="wrap"><div id="band-slot"></div><div id="prompt-slot"></div><div id="looks-slot"></div><div id="board-slot"></div><section class="results hb" aria-labelledby="hb-next-h"><div id="next-slot"></div><div id="numbers-slot"></div></section></div>';
  const $ = (id) => view.querySelector(`#${id}`);
  $('prompt-slot').innerHTML = String(promptView());
  $('looks-slot').innerHTML = String(looksView(LOOKS));

  // ---- preflight band ----
  let alive = true; // false once Home is left: a late answer must not write into a band that is gone
  loadPreflight(api).then((answer) => {
    if (!alive) return;
    const rows = preflightRows(answer);
    $('band-slot').innerHTML = String(bandView(rows));
    shellState.patch({ needs: rows.length });
  });

  // The top bar's "N things need you" link leads here: open the list and put focus on its chip.
  const openSetup = (ev) => {
    if (!ev.target.closest?.('a[href="#preflight"]')) return;
    const band = $('preflight');
    if (!band) return;
    band.open = true;
    band.querySelector('summary')?.focus();
  };
  document.addEventListener('click', openSetup);

  // ---- board ----
  const appData = getAppData();
  let expanded = [];
  const draw = createRedraw($('board-slot'), document); // writes only a changed board and keeps focus on the same button
  const drawBoard = () => {
    const { snapshot, status, error } = appData.store.get();
    if (!snapshot) {
      draw(status === 'error' ? String(boardErrorView(error ?? '')) : '');
      return;
    }
    const { search } = shellState.get();
    const board = buildBoard(snapshot.videos, { limit: Infinity, search });
    const limited = Object.freeze({ ...board, columns: board.columns.map((c) => (expanded.includes(c.key) ? c : Object.freeze({ ...c, rows: c.rows.slice(0, 3), hidden: c.count - Math.min(3, c.count) }))) });
    draw(String(boardView(limited, { expanded, search })));
    drawBlock();
  };

  // ---- the block under the board (W3.2 S5): "Next" from the same snapshot, the numbers asked for once the board is drawn ----
  let numbers; // undefined while loading, then { failed } or { failed: false, summary }
  let numbersAt = 0;
  let numbersAsked = false;
  const drawNext = createRedraw($('next-slot'), document);
  const drawNumbers = createRedraw($('numbers-slot'), document);
  function drawBlock() {
    const { snapshot } = appData.store.get();
    if (!snapshot) return;
    if (!numbersAsked) {
      numbersAsked = true;
      loadResults(api).then((answer) => {
        if (!alive) return;
        numbers = answer;
        numbersAt = Date.now();
        drawBlock();
      });
    }
    drawNext(String(nextView(nextStep(buildBoard(snapshot.videos, { limit: Infinity }), snapshot.needsYouIds, snapshot.videos))));
    try {
      drawNumbers(String(numbersView(numbers, numbersAt)));
    } catch (err) {
      // A reply that passed the shape check but cannot be drawn: the board stays, the numbers say they failed.
      console.error('Home numbers could not be drawn', err);
      numbers = Object.freeze({ failed: true });
      drawNumbers(String(numbersView(numbers, numbersAt)));
    }
  }
  $('board-slot').addEventListener('click', (ev) => {
    const more = ev.target.closest('[data-more]');
    if (more) {
      const key = more.dataset.more;
      expanded = expanded.includes(key) ? expanded.filter((k) => k !== key) : [...expanded, key];
      drawBoard();
      $('board-slot').querySelector(`[data-more="${key}"]`)?.focus();
    }
    if (ev.target.closest('[data-retry]')) appData.load({ force: true });
  });
  // A cover whose file is gone shows the plain placeholder instead of a broken picture.
  $('board-slot').addEventListener('error', (ev) => {
    const frame = ev.target.tagName === 'IMG' ? ev.target.parentElement : null;
    if (!frame) return;
    frame.classList.add('sc');
    frame.innerHTML = String(icon('film'));
  }, true);
  const stopData = appData.store.subscribe(drawBoard);
  const stopSearch = shellState.subscribe((next, prev) => { if (next.search !== prev.search) drawBoard(); });
  const stopJobs = appData.start();
  drawBoard();

  // ---- prompt ----
  const form = $('prompt');
  const topic = form.querySelector('#topic');
  const say = form.querySelector('.say');
  const button = form.querySelector('button[type="submit"]');
  const setPrompt = ({ busy = false, text = '', bad = false }) => {
    say.textContent = text;
    say.classList.toggle('bad', bad);
    button.disabled = busy;
    button.toggleAttribute('aria-busy', busy);
    button.firstChild.textContent = busy ? H.writing : H.write;
  };
  topic.addEventListener('keydown', (ev) => {
    if (isSubmitKey(ev)) {
      ev.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (button.disabled) return;
    const check = checkTopic(topic.value);
    if (!check.ok) {
      setPrompt({ text: check.error, bad: true });
      topic.focus();
      return;
    }
    setPrompt({ busy: true });
    try {
      await startVideo(api, check.title, made);
      topic.value = '';
      setPrompt({ text: fmt(H.started, { title: check.title }) });
      appData.load({ force: true });
    } catch (err) {
      setPrompt({ text: fmt(H.failed, { why: err?.message ?? String(err) }), bad: true });
    }
  });

  view.removeAttribute('aria-busy');
  return () => {
    alive = false;
    stopData();
    stopSearch();
    stopJobs();
    document.removeEventListener('click', openSetup);
  };
}
