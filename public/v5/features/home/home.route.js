// App v5: Home. One thing that needs him now (with Later), his week, what comes after, and beside them what the app is working on, the last
// 7 days and the new video box; on top the date and the posting line. The videos are the shared v2 app data (one snapshot: the numbers of
// Videos and of v2 Today); the board and "Your looks" are on Videos. Browser only: the rules are in the *.model.js files.
import { api } from '../../../v2/core/dom.js';
import { getAppData } from '../../../v2/core/store.js';
import { html } from '../../core/html.js';
import { createRedraw } from '../../core/redraw.js';
import { shellState } from '../../core/shell-state.js';
import { fmt } from '../../strings/en.js';
import { home as W } from '../../strings/en.home.js';
import { loadResults } from '../results/results.api.js';
import { loadReview } from '../review/review.api.js';
import { loadSettings } from '../settings/settings.api.js';
import { workerLine } from '../settings/safety.model.js';
import { loadPreflight } from './home.api.js';
import { preflightRows } from './home.model.js';
import { bandView } from './home.view.js';
import { mountPosting } from './home.posting.js';
import { mountPrompt } from './home.prompt.js';
import { factsOf } from './hero.model.js';
import { nextItems, readyId } from './next.model.js';
import { afterView, calmView, failedView, heroView, loadingView, wordsOf } from './now.view.js';
import { workingOn } from './side.model.js';
import { lastDaysView, workingView } from './side.view.js';
import { buildStrip, dayLine } from './week.model.js';
import { weekView } from './week.view.js';

let later = Object.freeze([]); // the items he put off, oldest press first: kept until the page is loaded again

const HAS_VIDEO = new Set(['review', 'post']); // the screens an item opens when it has a finished video: only then is its length asked for

const PAGE = html`<div class="wrap hm"><div class="day"><p class="date" id="day-slot"></p><div class="posting" id="posting-slot"></div></div><div id="band-slot"></div>
<div class="hgrid"><div class="hmain"><div id="now-slot"></div><p class="sr" id="now-say" role="status"></p><div id="week-slot"></div><div id="after-slot"></div></div>
<div class="rail"><div id="work-slot"></div><div id="days-slot"></div><div id="prompt-slot"></div></div></div></div>`;

export async function mount(view, route) {
  view.innerHTML = String(PAGE);
  const $ = (id) => view.querySelector(`#${id}`);
  const slots = Object.freeze(Object.fromEntries(['now', 'week', 'after', 'work', 'days'].map((name) => [name, createRedraw($(`${name}-slot`), document)])));
  const appData = getAppData();
  let settings; // undefined while it loads, null when it could not be read
  let numbers; // undefined while loading, then { failed } or { failed: false, summary }
  let numbersAt = 0;
  let hero = Object.freeze({ key: '', facts: null }); // what the app knows about the card's video

  // ---- the setup chip ----
  let alive = true; // false once Home is left: a late answer must not write into a band that is gone
  const openBand = () => {
    const band = $('preflight');
    if (!band) return;
    band.open = true;
    band.querySelector('summary')?.focus();
  };
  loadPreflight(api).then((answer) => {
    if (!alive) return;
    const rows = preflightRows(answer);
    $('band-slot').innerHTML = String(bandView(rows));
    shellState.patch({ needs: rows.length });
    if (route?.params?.setup) openBand(); // he pressed "N things need you" on another screen
  });
  // The top bar's "N things need you" link leads here: open the list and put focus on its chip.
  const openSetup = (ev) => { if (ev.target.closest?.('a[href="#preflight"]')) openBand(); };
  document.addEventListener('click', openSetup);

  const prompt = mountPrompt({ slot: $('prompt-slot'), api, onStarted: () => appData.load({ force: true }) });
  const posting = mountPosting({ slot: $('posting-slot'), doc: document, request: api, mode: () => (settings ? settings.publishing?.mode ?? null : settings), onChange: draw });

  // ---- drawing ----
  const itemsOf = (snapshot) => {
    const stopped = posting.ops()?.stopped ?? snapshot.stopped;
    return { items: nextItems({ videos: snapshot.videos, stopped, later }), total: snapshot.needsYou + (stopped ? 1 : 0) };
  };
  function drawNow(snapshot) {
    const { items, total } = itemsOf(snapshot);
    const [first, ...after] = items;
    askFacts(first);
    slots.now(String(first ? heroView(first, { facts: hero.facts, canWait: after.length > 0 }) : calmView(snapshot.videos.length > 0)));
    slots.after(String(afterView(after, total - 1)));
  }
  function drawWeek(snapshot) {
    if (settings === undefined) return; // the days need his time zone
    const { timezone, postTimes } = settings?.publishing ?? {};
    const now = Date.now();
    $('day-slot').textContent = dayLine(now, timezone);
    slots.week(String(weekView(buildStrip({ videos: snapshot.videos, now, tz: timezone, time: postTimes?.youtube ?? '' }), readyId(snapshot.videos))));
  }
  function drawSide(snapshot) {
    const ops = posting.ops();
    const waits = ops && (ops.paused.worker || ops.worker.running === false);
    slots.work(String(workingView(workingOn(snapshot.videos), waits ? workerLine(ops) : '')));
    try {
      slots.days(String(lastDaysView(numbers, numbersAt)));
    } catch (err) {
      // A reply that passed the shape check but cannot be drawn: the rest of Home stays, the numbers say they failed.
      console.error('Home numbers could not be drawn', err);
      numbers = Object.freeze({ failed: true });
      slots.days(String(lastDaysView(numbers, numbersAt)));
    }
  }
  function draw() {
    if (!alive) return;
    const { snapshot, status, error } = appData.store.get();
    if (!snapshot) {
      slots.now(String(status === 'error' ? failedView(error ?? '') : loadingView()));
      return;
    }
    drawNow(snapshot);
    drawWeek(snapshot);
    drawSide(snapshot);
    askNumbers();
  }

  // ---- what is asked for later ----
  /** The length and the checks of the card's video: one call per video and version, and the card is complete without the answer. */
  function askFacts(item) {
    const key = HAS_VIDEO.has(item?.to) ? `${item.id} ${item.updatedAt}` : '';
    if (key === hero.key) return;
    hero = Object.freeze({ key, facts: null });
    if (!key) return;
    loadReview(api, item.id).then(factsOf).then((facts) => {
      if (hero.key !== key) return;
      hero = Object.freeze({ key, facts });
      draw();
    }).catch((err) => console.warn('The length and checks of the next video could not be read', err));
  }
  let numbersAsked = false;
  function askNumbers() { // once, after the videos are drawn
    if (numbersAsked) return;
    numbersAsked = true;
    loadResults(api).then((answer) => {
      numbers = answer;
      numbersAt = Date.now();
      draw();
    });
  }
  loadSettings(api).then((answer) => answer.settings, () => null).then((answer) => {
    settings = answer;
    if (!alive) return;
    posting.paint();
    draw();
  });

  // ---- presses ----
  const onClick = (ev) => {
    const put = ev.target.closest('[data-later]')?.dataset.later;
    if (put) {
      later = Object.freeze([...later.filter((id) => id !== put), put]);
      draw();
      const [first] = itemsOf(appData.store.get().snapshot).items;
      if (first) $('now-say').textContent = fmt(W.nowIs, { title: wordsOf(first).title, video: first.title });
    }
    if (ev.target.closest('[data-new]')) prompt.focus();
    if (ev.target.closest('[data-retry]')) appData.load({ force: true });
  };
  // A cover whose file is gone shows the title on paper instead of a broken picture.
  const onError = (ev) => {
    const { title } = ev.target.dataset ?? {};
    if (ev.target.tagName !== 'IMG' || title === undefined) return;
    ev.target.parentElement.classList.add('paper');
    ev.target.replaceWith(Object.assign(document.createElement('span'), { className: 'pt', textContent: title }));
  };
  view.addEventListener('click', onClick);
  view.addEventListener('error', onError, true);

  // The app's own problem list says when posting was stopped or paused somewhere else: the posting line then reads the state again.
  const signs = (state) => JSON.stringify(state.snapshot?.problems.map((p) => p.short) ?? null);
  const stopData = appData.store.subscribe((next, prev) => {
    if (prev.snapshot && signs(next) !== signs(prev)) posting.refresh();
    draw();
  });
  const stopJobs = appData.start();
  draw();
  posting.refresh();

  view.removeAttribute('aria-busy');
  return () => {
    alive = false;
    stopData();
    stopJobs();
    posting.destroy();
    view.removeEventListener('click', onClick);
    view.removeEventListener('error', onError, true);
    document.removeEventListener('click', openSetup);
  };
}
