// App v5: Videos. Five tabs of rows over the shared v2 app data (the same videos Home and v2 count), the search of the top bar, Show more,
// Try again, and "Your looks" in a closed section below. The open tab is in the address (?tab=). Browser only.
import { api } from '../../../v2/core/dom.js';
import { getAppData } from '../../../v2/core/store.js';
import { formatHash, parseHash } from '../../../v2/core/route-parse.js';
import { shellState } from '../../core/shell-state.js';
import { html } from '../../core/html.js';
import { createRedraw } from '../../core/redraw.js';
import { icon } from '../../ui/icons.js';
import { LOOKS } from '../home/home.model.js';
import { PAGE, videosPage } from './videos.model.js';
import { errorView, loadingView, looksView, pageView } from './videos.view.js';
import { findStoryLink } from '../ideas/ways-in.js';
import { videosLink } from '../pictures/pictures.link.view.js';
import { mountVideosLink } from '../pictures/pictures.waiting.js';
import { paperReels } from '../riso/ways-in.js';

let left = null; // { tab, shown } he opened a video from: the way back ("My videos" has no tab in its address) shows it again, once

/** The place he opens at: the tab of the address, else the one he left through a row. */
function startAt(tab) {
  const back = left;
  left = null;
  return back && (!tab || tab === back.tab) ? back : { tab: tab ?? '', shown: PAGE };
}

const isPaused = (snapshot) => snapshot.problems.some((p) => p.id === 'worker-paused');

export async function mount(view, route) {
  view.innerHTML = String(html`<div class="wrap videos-page"><div class="pic-vwrap">${findStoryLink()}<div id="pics-link">${videosLink(0)}</div></div><div id="videos-slot"></div>${looksView(LOOKS)}</div>`);
  const slot = view.querySelector('#videos-slot');
  const appData = getAppData();
  let { tab, shown } = startAt(route?.params?.tab);
  let open = tab; // the tab on screen: while searching it can be another one than he chose
  let reels = new Map(); // the videos that have a paper reel
  let gone = false;
  const draw = createRedraw(slot, document); // writes only a changed page and keeps focus on the same button

  function drawPage() {
    const { snapshot, status, error } = appData.store.get();
    if (!snapshot) { draw(String(status === 'error' ? errorView(error ?? '') : loadingView())); return; }
    const { search } = shellState.get();
    const page = videosPage(snapshot.videos, { tab, search, shown, workerPaused: isPaused(snapshot) });
    open = page.tab;
    if (!page.searching) tab = page.tab; // it stays open when new data empties it
    draw(String(pageView(page, { search, stale: status === 'error', reels })));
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
  });
  view.querySelector('[data-drafts]').addEventListener('click', () => {
    shellState.patch({ search: '' }); // a search shows its matches in any tab: the button promises all his drafts
    openTab('drafts');
    focusTab();
  });
  // A cover whose file is gone shows the plain placeholder instead of a broken picture.
  slot.addEventListener('error', (ev) => {
    const frame = ev.target.tagName === 'IMG' ? ev.target.parentElement : null;
    if (!frame) return;
    frame.classList.add('sc');
    frame.innerHTML = String(icon('film'));
  }, true);
  const stopData = appData.store.subscribe(drawPage);
  const stopSearch = shellState.subscribe((next, prev) => {
    if (next.search === prev.search) return;
    shown = PAGE;
    drawPage();
  });
  const stopJobs = appData.start();
  const stopPics = mountVideosLink({ slot: view.querySelector('#pics-link'), api }); // picture posts waiting for him: the link says how many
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
    stopPics();
    window.removeEventListener('hashchange', followAddress);
  };
}
