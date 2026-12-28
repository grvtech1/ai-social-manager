// App v5: Home. One thing that needs him now (with Later), his week, what comes after, and beside them the new video box, what the app is
// working on and the last 7 days; on top the date and the posting line. The videos are the shared v2 app data, and what needs him is counted
// like the Videos tab "Needs you"; the board and "Your looks" are on Videos. Browser only: the rules are in the *.model.js files.
import { api } from '../../../v2/core/dom.js';
import { getJobs } from '../../../v2/core/jobs.js';
import { getAppData } from '../../../v2/core/store.js';
import { html } from '../../core/html.js';
import { browserStorage } from '../../core/drafts.js';
import { focusInPlace } from '../../core/focus-in-place.js';
import { createRedraw } from '../../core/redraw.js';
import { shellState } from '../../core/shell-state.js';
import { fmt } from '../../strings/en.js';
import { home as W } from '../../strings/en.home.js';
import { loadResults } from '../results/results.api.js';
import { loadReview } from '../review/review.api.js';
import { loadSettings } from '../settings/settings.api.js';
import { workerLine } from '../settings/safety.model.js';
import { loadPreflight, loadSetupDone } from './home.api.js';
import { preflightRows } from './home.model.js';
import { bandView, briefLinkView } from './home.view.js';
import { hisRows } from './fix-places.js';
import { onPictureError } from '../../ui/video-picture.js';
import { mountPosting } from './home.posting.js';
import { mountPrompt } from './home.prompt.js';
import { factsOf } from './hero.model.js';
import { readLater, saveLater } from './later.store.js';
import { STOPPED_ID, homePlan, readyId, stillLater } from './next.model.js';
import { afterView, calmView, failedView, heroView, loadingView, pileView, wordsOf } from './now.view.js';
import { signInState } from './status.model.js';
import { waitsForWords, withJobs, workingOn } from './side.model.js';
import { lastDaysView, workingView } from './side.view.js';
import { mountWaiting } from '../pictures/pictures.waiting.js';
import { mountCommentsLine } from '../comments/comments.waiting.js';
import { recordChoices } from '../record/chooser.model.js';
import { chooserView } from '../record/chooser.view.js';
import { filmedLine, filmedView } from '../recording/ways-in.js';
import { buildStrip, dayLine } from './week.model.js';
import { weekView } from './week.view.js';

const storage = browserStorage();
let later = readLater(storage); // the keys of the items he put off, oldest press first: a reload keeps them
const putOff = (keys) => {
  if (keys.join() !== later.join()) saveLater(storage, keys);
  later = Object.freeze(keys);
};

const HAS_VIDEO = new Set(['review', 'post']); // the screens an item opens when it has a finished video: only then is its length asked for

const PAGE = html`<div class="wrap hm"><div class="day" id="day"><div class="dcol" id="dcol"><p class="date" id="day-slot"></p><div id="brief-slot"></div></div><div id="prompt-slot"><div id="topic-slot"></div><div id="filmed-slot">${filmedLine}</div></div><div class="posting" id="posting-slot"></div></div><div id="band-slot"></div><div id="comments-slot"></div>
<div class="desk" id="desk"><div id="now-slot"></div><p class="sr" id="now-say" role="status"></p><div id="pile-slot"></div></div><div class="wk" id="week-slot"></div>
<div class="hgrid"><div class="hmain" id="after-slot"></div>
<div class="rail"><div id="work-slot"></div><button type="button" class="hmore" aria-expanded="false" aria-controls="record-slot days-slot">${W.more}</button><div id="record-slot"></div><div id="pics-slot"></div><div id="days-slot"></div></div></div></div>`;

// On a phone the thing that needs him comes first, then the topic box, the posting switch, the brief and the setup list; on a
// wide window those stand on top. A setup list with only a technician's lines has no chip and only a quiet head: it stands at
// the end of the page, out of the first screen. A part is moved only when its place changes: a move takes the focus away, so
// after a turn of the phone it is given back (the topic he types, an open question).
function orderForWidth($, narrow = globalThis.matchMedia?.('(max-width: 640px)')) {
  let tech = false;
  const placeBand = () => {
    if (tech) $('days-slot').after($('band-slot'));
    else $(narrow?.matches ? 'comments-slot' : 'day').after($('band-slot'));
  };
  const place = () => {
    if (narrow?.matches) {
      $('pile-slot').before($('day'), $('comments-slot'));
      $('posting-slot').after($('brief-slot'));
    } else {
      $('desk').before($('day'), $('comments-slot'));
      $('day-slot').after($('brief-slot'));
    }
    placeBand();
  };
  place();
  const turned = () => {
    const on = document.activeElement;
    place();
    if (on !== document.activeElement) on?.focus({ preventScroll: true });
  };
  narrow?.addEventListener('change', turned);
  const technicianOnly = (next) => {
    if (next === tech) return;
    tech = next;
    placeBand();
  };
  return Object.freeze({ technicianOnly, stop: () => narrow?.removeEventListener('change', turned) });
}

export async function mount(view, route) {
  view.innerHTML = String(PAGE);
  const $ = (id) => view.querySelector(`#${id}`);
  const order = orderForWidth($);
  const redraws = Object.freeze(Object.fromEntries(['now', 'filmed', 'pile', 'week', 'after', 'work', 'record', 'days'].map((name) => [name, createRedraw($(`${name}-slot`), document)])));
  /** Draws a slot. When the control he was on is gone (its item changed), the focus goes to the heading: Enter must not act on another item. */
  const put = (name, markup) => {
    const slot = $(`${name}-slot`);
    const had = slot.contains(document.activeElement);
    redraws[name](String(markup));
    if (!had || slot.contains(document.activeElement)) return;
    const heading = slot.querySelector('h1,h2') ?? $('now-h');
    heading?.setAttribute('tabindex', '-1');
    focusInPlace(heading);
  };
  const appData = getAppData();
  let settings; // the last ones that could be read: undefined while they load, null when they never could
  let mode; // how posts go out, read again with the posting state: undefined while it loads, null when the last reading failed
  let setup; // the last answer of the setup check, the same way
  let readings = 0; // the newest reading wins
  let numbers; // undefined while loading, then { failed } or { failed: false, summary }
  let numbersAt = 0;
  let pollFailed = false;
  let offline = false; // the app's last answer failed: what is on the page may be old
  let hero = Object.freeze({ key: '', facts: null }); // what the app knows about the card's video

  // ---- the setup list (its chip is in the top bar) ----
  let alive = true; // false once Home is left: a late answer must not write into a band that is gone
  const openBand = () => {
    const band = $('preflight');
    if (!band) return;
    band.open = true;
    band.querySelector('summary')?.focus();
  };
  const drawBand = (slot, markup) => {
    const [open, had] = [$('preflight')?.open, slot.contains(document.activeElement)];
    slot.innerHTML = markup;
    if (open && $('preflight')) $('preflight').open = true;
    if (had) slot.querySelector('summary')?.focus();
  };
  let band = null; // its markup: it is written again only when it changed
  let setupCount = null; // "4 of 6 done" in its head, the last reading
  const paintBand = (slot, rows) => {
    const markup = String(bandView(rows, setupCount));
    if (markup !== band) drawBand(slot, markup);
    band = markup;
    order.technicianOnly(Boolean(slot.querySelector('.tech-only')));
  };
  const readSetup = (mine) => loadPreflight(api).then((answer) => {
    if (!alive) return;
    if (mine !== readings) return answer;
    const first = setup === undefined;
    setup = answer;
    posting.paint();
    if (!answer && !first) return answer; // the list that is there stays
    const rows = preflightRows(answer);
    paintBand($('band-slot'), rows);
    if (rows.length) loadSetupDone(api).then((count) => {
      if (!alive || mine !== readings) return;
      setupCount = count;
      paintBand($('band-slot'), rows);
    });
    const his = hisRows(rows); // a technician's lines are not his points
    shellState.patch({ needs: his.length, needsBlock: his.filter((r) => r.level === 'block').length });
    if (first && route?.params?.setup) openBand(); // he pressed "Setup: N to do" on another screen
    return answer;
  });
  // "Check again", on a line the app has no screen for: the list is read again, and the line under it says so when nothing changed.
  const againOf = (id) => [...view.querySelectorAll('button[data-again]')].find((b) => b.dataset.again === id);
  const checkAgain = async (ev) => {
    const button = ev.target.closest?.('button[data-again]');
    if (!button || button.getAttribute('aria-busy') === 'true') return;
    const id = button.dataset.again;
    const had = document.activeElement === button;
    button.setAttribute('aria-busy', 'true');
    button.textContent = W.setup.checking;
    const answer = await readSetup(readings);
    if (!alive) return;
    const now = againOf(id);
    if (!now) { if (had && !$('preflight')) focusInPlace($('now-h')); return; } // the line is gone
    now.removeAttribute('aria-busy');
    now.textContent = W.setup.again;
    if (had) now.focus();
    view.querySelector('.band-said').textContent = answer ? W.setup.same : W.setup.unread;
  };
  view.addEventListener('click', checkAgain);
  // The top bar's "Setup: N to do" link leads here: open the list and put focus on its head (no jump: the focus brings it
  // into view, and the address stays Home).
  const openSetup = (ev) => {
    if (!ev.target.closest?.('a[href="#preflight"]') || !$('preflight')) return;
    ev.preventDefault();
    openBand();
  };
  document.addEventListener('click', openSetup);
  // Closed, the list is gone from the page: the focus goes back to the chip that opened it.
  const onToggle = (ev) => { if (ev.target.id === 'preflight' && !ev.target.open) document.querySelector('.top .needs')?.focus(); };
  view.addEventListener('toggle', onToggle, true);

  const prompt = mountPrompt({ slot: $('topic-slot'), api, onStarted: () => appData.load({ force: true }) });
  const posting = mountPosting({ slot: $('posting-slot'), doc: document, request: api, facts: () => ({ mode, signIn: signInState(setup, settings?.publishing?.platforms), offline }), onChange: draw });
  /** Everything the posting line says is read together: the state, the mode and the sign-ins. */
  function readPosting() {
    readings += 1;
    const mine = readings;
    posting.refresh();
    readSetup(mine);
    loadSettings(api).then((answer) => answer.settings, () => null).then((answer) => {
      if (!alive || mine !== readings) return;
      mode = answer?.publishing?.mode ?? null;
      settings = answer ?? settings ?? null;
      posting.paint();
      draw();
    });
  }

  // ---- drawing ----
  const byHand = () => settings?.publishing?.mode === 'export_only';
  const activeJobs = () => { const { jobs, at } = getJobs().snapshot(); return at === null ? undefined : jobs; }; // undefined: no answer yet
  /** The snapshot with the jobs of now: every list here and "The app is working on" read the same, so a video stands in one of them only. */
  const dataNow = () => { const { snapshot } = appData.store.get(); return snapshot && { ...snapshot, videos: withJobs(snapshot.videos, activeJobs()) }; };
  const planOf = (snapshot) => {
    const stopped = posting.ops()?.stopped ?? snapshot.stopped;
    putOff(stillLater(later, { videos: snapshot.videos, stopped }));
    return homePlan({ videos: snapshot.videos, stopped, later });
  };
  /** With no video yet the new video box is the one thing to do: it goes under the card's words. Moved, never drawn twice; his typing stays. */
  function placePrompt(isFirst) {
    const box = $('prompt-slot');
    if ((box.parentElement === $('day')) === !isFirst) return;
    const typing = box.contains(document.activeElement) ? document.activeElement : null;
    if (isFirst) $('now-slot').after(box);
    else $('dcol').after(box);
    view.querySelector('.hm').classList.toggle('first', isFirst);
    typing?.focus({ preventScroll: true });
  }
  function drawNow(snapshot) {
    const plan = planOf(snapshot);
    const { first } = plan;
    askFacts(first);
    const canWait = plan.needs.count + plan.ready.count + plan.ideas.count > 0;
    put('now', first ? heroView(first, { facts: hero.facts, canWait, manual: byHand() }) : calmView(snapshot.videos.length > 0, waitsForWords(snapshot.videos)));
    placePrompt(!first && !snapshot.videos.length);
    put('filmed', filmedView(!first && !snapshot.videos.length));
    put('pile', pileView(plan, { manual: byHand() }));
    put('after', afterView(plan, { manual: byHand() }));
  }
  function drawWeek(snapshot) {
    if (settings === undefined) return; // the days need his time zone
    const { timezone, postTimes } = settings?.publishing ?? {};
    const now = Date.now();
    $('day-slot').textContent = dayLine(now, timezone);
    const days = buildStrip({ videos: snapshot.videos, now, tz: timezone, time: postTimes?.youtube ?? '' });
    put('week', html`${weekView(days, readyId(snapshot.videos), { manual: byHand(), first: !snapshot.videos.length })}`);
  }
  function drawSide(snapshot) {
    const ops = posting.ops();
    const waits = ops && (ops.paused.worker || ops.worker.running === false);
    put('work', workingView(workingOn(snapshot.videos, activeJobs()), waits ? workerLine(ops) : '', { offline, said: planOf(snapshot).first ? '' : waitsForWords(snapshot.videos)?.id }));
    put('record', snapshot.videos.length ? chooserView(recordChoices(snapshot.videos)) : '');
    try {
      put('days', lastDaysView(numbers, numbersAt));
    } catch (err) {
      // A reply that passed the shape check but cannot be drawn: the rest of Home stays, the numbers say they failed.
      console.error('Home numbers could not be drawn', err);
      numbers = Object.freeze({ failed: true });
      put('days', lastDaysView(numbers, numbersAt));
    }
  }
  function draw() {
    if (!alive) return;
    const { status, error } = appData.store.get();
    const snapshot = dataNow();
    if (!snapshot) {
      put('now', status === 'error' ? failedView(error ?? '') : loadingView());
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

  // ---- presses ----
  const onClick = (ev) => {
    const key = ev.target.closest('[data-later]')?.dataset.later;
    if (key) {
      putOff([...later.filter((k) => k !== key), key]);
      draw();
      view.querySelector('[data-later]')?.focus(); // his own press: the next one's Later has the focus
      const { first } = planOf(dataNow());
      if (first) $('now-say').textContent = fmt(W.nowIs, { title: wordsOf(first, byHand()).title, video: first.title });
    }
    if (ev.target.closest('[data-new]')) prompt.focus();
    const more = ev.target.closest('.hmore');
    if (more) more.setAttribute('aria-expanded', String(more.parentElement.classList.toggle('all')));
    if (ev.target.closest('[data-retry]')) appData.load({ force: true });
  };
  const onError = (ev) => {
    if (ev.target.tagName === 'IMG' && ev.target.dataset.title !== undefined) ev.target.parentElement.classList.add('paper');
    onPictureError(ev);
  };
  view.addEventListener('click', onClick);
  view.addEventListener('error', onError, true);

  // Does the app answer? Both the videos and the jobs have to; when it answers again, the posting line is read again.
  function heard() {
    const now = pollFailed || appData.store.get().status === 'error';
    if (now === offline) return;
    offline = now;
    posting.paint();
    if (!offline) readPosting();
  }
  // The app's own problem list says when posting was stopped or paused somewhere else: the posting line then reads the state again.
  const signs = (state) => JSON.stringify(state.snapshot?.problems.map((p) => p.short) ?? null);
  const stopData = appData.store.subscribe((next, prev) => {
    if (prev.snapshot && signs(next) !== signs(prev)) readPosting();
    heard();
    draw();
  });
  // The jobs poller asks the app every few seconds: a failed answer means that nothing here is sure any more, and "Posting is on" goes away.
  const stopPoll = getJobs().subscribe((ev) => {
    if (ev.type === 'change') return; // a tick follows, and the videos are read again
    pollFailed = ev.type === 'error';
    heard();
    draw();
  });
  const onVisible = () => { if (document.visibilityState === 'visible') readPosting(); };
  document.addEventListener('visibilitychange', onVisible);
  const stopJobs = appData.start();
  const stopPics = mountWaiting({ slot: $('pics-slot'), api }); // how many picture posts wait for him (nothing is drawn when none do)
  // Today's brief has a way in only when it has something to tell; without it Home is whole.
  api('GET', '/api/brief').then((answer) => { if (alive) $('brief-slot').innerHTML = String(briefLinkView(answer)); },
    (err) => console.warn('Home: today\'s brief could not be read', err));
  const stopComments = mountCommentsLine({ slot: $('comments-slot'), api }); // one line when somebody waits for an answer
  draw();
  readPosting();

  view.removeAttribute('aria-busy');
  return () => {
    alive = false;
    // A stop can be released and made again while Home is closed, and nothing here would see it: it is never put off past this screen.
    later = Object.freeze(later.filter((k) => k !== STOPPED_ID));
    stopData();
    stopJobs();
    stopPics();
    stopComments();
    stopPoll();
    document.removeEventListener('visibilitychange', onVisible);
    order.stop();
    posting.destroy();
    view.removeEventListener('click', onClick);
    view.removeEventListener('error', onError, true);
    view.removeEventListener('click', checkAgain);
    document.removeEventListener('click', openSetup);
    view.removeEventListener('toggle', onToggle, true);
  };
}
