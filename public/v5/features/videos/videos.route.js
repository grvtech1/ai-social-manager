// App v5: Videos. Five tabs of rows over the shared v2 app data (the same videos Home and v2 count), the search of the top bar, Show more,
// Try again, and "Your looks" in a closed section below. The open tab is in the address (?tab=). Browser only.
import { onPictureError } from '../../ui/video-picture.js';
import { api } from '../../../v2/core/dom.js';
import { getJobs } from '../../../v2/core/jobs.js';
import { getAppData } from '../../../v2/core/store.js';
import { formatHash, parseHash } from '../../../v2/core/route-parse.js';
import { shellState } from '../../core/shell-state.js';
import { html } from '../../core/html.js';
import { createRedraw } from '../../core/redraw.js';
import { LOOKS } from '../home/home.model.js';
import { withJobs } from '../home/side.model.js';
import { PAGE, focusAfter, shownPlans, videosPage } from './videos.model.js';
import { errorView, loadingView, looksView, pageView } from './videos.view.js';
import { paperReels } from '../riso/ways-in.js';
import { fmt } from '../../strings/en.js';
import { ASIDE } from '../../strings/en.aside.js';

let left = null; // { tab, shown } he opened a video from: the way back ("My videos" has no tab in its address) shows it again, once

/** The place he opens at: the tab of the address, else the one he left through a row. */
function startAt(tab) {
  const back = left;
  left = null;
  return back && (!tab || tab === back.tab) ? back : { tab: tab ?? '', shown: PAGE };
}

const isPaused = (snapshot) => snapshot.problems.some((p) => p.id === 'worker-paused');

export async function mount(view, route) {
  view.innerHTML = String(html`<div class="wrap videos-page"><p class="sr" role="status" id="videos-said"></p><div id="videos-slot"></div>${looksView(LOOKS)}</div>`);
  const slot = view.querySelector('#videos-slot');
  const appData = getAppData();
  let { tab, shown } = startAt(route?.params?.tab);
  let open = tab; // the tab on screen: while searching it can be another one than he chose
  let reels = new Map(); // the videos that have a paper reel
  let gone = false;
  const draw = createRedraw(slot, document); // writes only a changed page and keeps focus on the same button
  let ui = Object.freeze({ asking: '', listing: false, awayOpen: false, said: '' }); // "Set aside": what is open and the last thing said
  let page = null; // the model on screen
  let sending = false;

  function drawPage() {
    const { snapshot, status, error } = appData.store.get();
    if (!snapshot) { draw(String(status === 'error' ? errorView(error ?? '') : loadingView())); return; }
    const { search } = shellState.get();
    page = videosPage(withJobs(snapshot.videos, getJobs().snapshot().jobs), { tab, search, shown, workerPaused: isPaused(snapshot), aside: snapshot.aside });
    open = page.tab;
    if (!page.searching) tab = page.tab; // it stays open when new data empties it
    draw(String(pageView(page, { search, stale: status === 'error', reels, ...ui })));
  }

  const setUi = (next) => { ui = Object.freeze({ ...ui, ...next }); drawPage(); };
  const focusOn = (name) => {
    const el = slot.querySelector(`[data-focus="${CSS.escape(name)}"]`);
    el?.focus();
    return Boolean(el);
  };
  /** The line that is always on the page, so a screen reader hears what happened (the drawn one is made new each time). */
  const announce = (text) => {
    const line = view.querySelector('#videos-said');
    line.textContent = '';
    requestAnimationFrame(() => { line.textContent = text; });
  };

  /** His press on "Set aside" or "Bring back": the videos themselves are not changed. */
  async function move(path, body, said, targets) {
    if (sending || !body.ids.length) return;
    sending = true;
    let went = targets;
    try {
      await api('POST', path, body);
      ui = Object.freeze({ ...ui, asking: '', listing: false, said });
    } catch (err) {
      ui = Object.freeze({ ...ui, asking: '', listing: false, said: fmt(ASIDE.failed, { why: String(err?.message ?? err) }) });
      went = [];
    }
    await appData.load({ force: true }); // after a refusal too: the page he pressed from may be old
    sending = false;
    if (gone) return;
    drawPage();
    announce(ui.said);
    went.some(focusOn);
  }
  const setAside = (ids, old = false) => move('/api/set-aside', { ids, planned: shownPlans(page, ids), old }, ASIDE.done, focusAfter(page, ids.length === 1 ? ids[0] : null));

  /** "Try again" on a row whose script was not written: the same request the Script screen sends. */
  async function writeAgain(id) {
    if (sending) return;
    sending = true;
    try {
      await api('POST', `/api/content/${encodeURIComponent(id)}/regenerate`, { stage: 'script' });
      ui = Object.freeze({ ...ui, said: '' });
      await appData.load({ force: true });
    } catch (err) {
      ui = Object.freeze({ ...ui, said: fmt(ASIDE.failed, { why: String(err?.message ?? err) }) });
    } finally {
      sending = false;
      if (!gone) { drawPage(); announce(ui.said); }
    }
  }

  function asideClick(target) {
    const again = target.closest('[data-again]')?.dataset.again;
    if (again) return writeAgain(again);
    const row = target.closest('[data-aside]')?.dataset.aside;
    if (row) {
      const stands = page?.groups.flatMap((g) => g.rows).find((r) => r.id === row)?.aside;
      if (!stands?.length) return setAside([row]);
      setUi({ asking: row, said: '' });
      return focusOn(`no-${row}`);
    }
    const yes = target.closest('[data-aside-yes]')?.dataset.asideYes;
    if (yes) return setAside([yes]);
    if (target.closest('[data-aside-no]')) { const kept = ui.asking; setUi({ asking: '' }); return focusOn(`aside-${kept}`); }
    if (target.closest('[data-old]')) { setUi({ listing: true, said: '' }); return focusOn('old-no'); }
    if (target.closest('[data-old-no]')) { setUi({ listing: false }); return focusOn('old'); }
    if (target.closest('[data-old-yes]')) return setAside(page.old.map((r) => r.id), true);
    const back = target.closest('[data-bring]')?.dataset.bring;
    return back ? move('/api/bring-back', { ids: [back] }, ASIDE.returned, focusAfter(page, back, true)) : undefined;
  }

  function openTab(key) {
    tab = key;
    shown = PAGE;
    history.replaceState(history.state, '', formatHash({ name: 'videos', params: { tab } }));
    drawPage();
  }

  /** The menu link goes to the plain address, which the router may count as the page already open: the tab follows the address. */
  function followAddress() {
    const to = parseHash(location.hash);
    if (to?.name !== 'videos') return;
    tab = to.params.tab ?? '';
    shown = PAGE;
    drawPage();
  }

  function showMore() {
    const before = slot.querySelectorAll('.vc').length;
    shown += PAGE;
    drawPage();
    slot.querySelectorAll('.vc .vl')[before]?.focus(); // the first new row: the button may be gone
  }
  const focusTab = () => slot.querySelector('[data-tab][aria-pressed="true"]')?.focus(); // the button he pressed is gone or far below

  slot.addEventListener('click', (ev) => {
    const key = ev.target.closest('[data-tab]')?.dataset.tab;
    if (key) openTab(key);
    if (ev.target.closest('[data-more]')) showMore();
    if (ev.target.closest('[data-clear]')) { shellState.patch({ search: '' }); focusTab(); }
    if (ev.target.closest('.vc a')) left = { tab: open, shown };
    if (ev.target.closest('[data-retry]')) appData.load({ force: true });
    asideClick(ev.target);
  });
  slot.addEventListener('toggle', (ev) => { if (ev.target.matches?.('.vaside')) ui = Object.freeze({ ...ui, awayOpen: ev.target.open }); }, true);
  view.querySelector('[data-drafts]').addEventListener('click', () => {
    shellState.patch({ search: '' }); // a search shows its matches in any tab: the button promises all his drafts
    openTab('drafts');
    focusTab();
  });
  slot.addEventListener('error', onPictureError, true);
  const stopData = appData.store.subscribe(drawPage);
  const stopSearch = shellState.subscribe((next, prev) => {
    if (next.search === prev.search) return;
    shown = PAGE;
    drawPage();
  });
  const stopJobs = appData.start();
  const stopPoll = getJobs().subscribe((ev) => { if (ev.type === 'tick') drawPage(); }); // a step that begins or ends shows at once, as on Home
  window.addEventListener('hashchange', followAddress);
  drawPage();
  paperReels(api).then((found) => {
    if (gone || !found.size) return;
    reels = found;
    drawPage();
  });

  view.removeAttribute('aria-busy');
  return () => {
    gone = true;
    stopData();
    stopSearch();
    stopJobs();
    stopPoll();
    window.removeEventListener('hashchange', followAddress);
  };
}
