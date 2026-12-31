// App v5: Ideas (#/ideas?view=today|later|drafts|trending|channels|topics|sources&id=<topic>). The one or two stories worth a video today and why;
// one press starts the video; the rest waits in Later and the other views. Nothing is posted or spent here: "Make this video" starts a script,
// and reading pages or searching happens only on his press. Browser only: the rules are in the *.model.js files, the markup in the *.view.js files.
import { createWriteGuard, lostReply } from '../../core/write-guard.js';
import { api } from '../../../v2/core/dom.js';
import { parseHash } from '../../../v2/core/route-parse.js';
import { html } from '../../core/html.js';
import { createRedraw } from '../../core/redraw.js';
import { browserStorage } from '../../core/drafts.js';
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { LATER_KEY } from '../../../v2/features/ideas/ideas.later.js';
import { loadSettings } from '../settings/settings.api.js';
import { boardKey, buildBoard, stepId, videosByTopic } from './board.model.js';
import { unreadList, headView, tabsView, viewOf } from './frame.view.js';
import { loadDrafts, loadRuns, loadTopics, loadVideos, loadWorked, runResearch } from './ideas.api.js';
import { splitByLane, researchState } from './lists.model.js';
import { createMake } from './make.js';
import { createShelf } from './shelf.js';
import { laterView } from './later.view.js';
import { toastView } from './today.view.js';
import { createTodayTab } from './today.tab.js';
import { createStorySheet } from './story.sheet.js';
import { revealTab } from './strip.js';
import { createDraftsTab } from './drafts.tab.js';
import { createChannelsTab, createTrendingTab } from './radar.tab.js';
import { createTopicsTab } from './topics.tab.js';
import { createSourcesTab } from './sources.tab.js';
import { keepCaret } from './typing.js';
import { workedLine } from './worked.model.js';
import { storyHref, viewHref } from './words.js';

const PAGE = html`<div class="wrap id-page"><div id="id-head"></div><div id="id-tabs"></div><div id="id-body"></div><div id="id-extra"></div>
<p class="sr" id="id-say" role="status"></p><div id="id-toast"></div><dialog class="id-sheet" aria-labelledby="sheet-h"></dialog></div>`;
const POLL_MS = 5_000;
const POLLS = 120; // 10 minutes
const STALE_MS = 30_000;
const LAY_MS = 350;
const NARROW = '(max-width: 640px)'; // a phone: the line about what worked takes rows of its own
const CONTROL = 'a, button, input, textarea, select, summary';
const TYPING = 'input, textarea, select, [contenteditable="true"]';

let said = null; // the last line about what worked, while the app is open

export async function mount(view) {
  view.innerHTML = String(PAGE);
  view.removeAttribute('aria-busy');
  const $ = (id) => view.querySelector(`#${id}`);
  const sheet = view.querySelector('dialog');
  const extra = $('id-extra'); // held: it moves between the board and its own place under the body
  const draw = Object.fromEntries(['id-head', 'id-tabs', 'id-body', 'id-extra', 'id-toast'].map((id) => [id, createRedraw($(id), document)]));
  const drawSheet = createRedraw(sheet, document);
  const timers = window;
  const control = new AbortController();

  let alive = true;
  let data = Object.freeze({ topics: null, offTopics: [], error: null, runs: undefined, settings: null, drafts: null, videos: [], worked: said });
  let at = { view: 'today', id: '' };
  let asking = ''; // the story whose "Not for me" reasons are open
  let current = ''; // the story the keys point at
  let headSay = '';
  let researching = false; // he pressed "Look for new stories" here and it has not finished
  let pollTimer = null;
  let polls = 0;
  let loadedAt = 0;
  let pushed = false; // the open sheet was pushed on the history by this screen, so Close can step back
  let storyOpen = ''; // the story whose sheet is on screen
  let tab = null;
  let laid = false; // the cuttings are laid down once, when the board first opens

  const patch = (next) => { data = Object.freeze({ ...data, ...next }); redraw(); };
  const say = (text) => { if (alive) $('id-say').textContent = text; };
  const videos = () => videosByTopic(data.videos);
  const shelf = createShelf({
    api, storage: browserStorage(window), timers, onChange: () => redraw(),
    onFail: (err) => { if (lostReply(err)) readTopics(); }, // the toast says it; after a lost answer only the list knows
  });
  const once = createWriteGuard(); // the second tap of a double click would act on the story that slid into place
  const make = createMake({ api, onChange: () => redraw(), open: (href) => { if (alive) window.location.hash = href; } });
  const board = () => {
    const { laterIds, hidden } = shelf.state();
    return buildBoard(data.topics, { now: Date.now(), laterIds, hidden, videos: videos(), offTopics: data.offTopics, maxAgeDays: data.settings?.research?.newsMaxAgeDays ?? 7 });
  };
  const ui = () => ({ ...make.state(), asking });
  const focus = (key) => view.querySelector(`[data-focus="${key}"]`)?.focus();
  const focusStory = (id) => { if (id) (view.querySelector(`#id-body [data-story="${id}"]`) ?? view.querySelector('#id-body [data-story]'))?.focus(); };

  const ctx = {
    api, timers, say, focus, patch,
    now: () => Date.now(), alive: () => alive, data: () => data, videos, board, ui,
    hidden: () => shelf.state().hidden,
    laterIds: () => shelf.state().laterIds,
    redraw: () => redraw(),
    reloadTopics: () => readTopics(),
    go: (href) => { window.location.hash = href; },
    readNews: (url) => { tabs.today.fill(url); move(viewHref('today')); view.querySelector('[data-focus="paste:go"]')?.focus(); },
  };
  const story = createStorySheet(ctx);
  const later = {
    body: () => (data.topics ? laterView(board().later, ui()) : data.error ? unreadList(W.laterView.head, data.error, 'retry') : html`<p class="id-empty" role="status">${W.loading}</p>`),
    click(act, el) {
      if (act !== 'putback') return false;
      const title = data.topics?.find((t) => t.id === el.dataset.id)?.title ?? '';
      shelf.putBack(el.dataset.id);
      say(fmt(W.laterView.put, { title }));
      view.querySelector('#view-h')?.focus();
      return true;
    },
  };
  const tabs = {
    today: createTodayTab(ctx), later, drafts: createDraftsTab(ctx), trending: createTrendingTab(ctx),
    channels: createChannelsTab(ctx), topics: createTopicsTab(ctx), sources: createSourcesTab(ctx),
  };

  // ---- drawing ----
  function research() {
    if (data.runs === undefined) return null;
    const state = researchState(data.runs);
    return researching ? { ...state, state: 'running' } : state;
  }
  function redraw() {
    if (alive && tab) keepCaret(document, paint);
  }
  let tabStrip = null; // the strip last brought to the open tab: not again while it stands, or his own scrolling would be undone
  function paint() {
    const laterCount = data.topics ? board().later.length : 0;
    draw['id-head'](String(headView({ research: research(), say: headSay, worked: data.worked })));
    draw['id-tabs'](String(tabsView(at.view, { later: laterCount, drafts: data.drafts?.drafts?.length ?? 0 })));
    const row = $('id-tabs').querySelector('.id-tabs-row');
    if (row !== tabStrip) { tabStrip = row; revealTab(row); }
    draw['id-body'](String(tab.body()));
    placeExtra();
    tab.after?.($('id-body'));
    if (!laid && data.topics && at.view === 'today') { laid = true; $('id-body').classList.add('lay'); timers.setTimeout(() => $('id-body')?.classList.remove('lay'), LAY_MS); }
    draw['id-extra'](String(tab.extra?.() ?? ''));
    draw['id-toast'](String(toastView(shelf.state().last, shelf.state().failed)));
    drawStory();
  }
  /** "Paste a link" sits right after the first cuttings (seen without scrolling); on the other views it goes back under the body. */
  function placeExtra() {
    const anchor = $('id-body').querySelector('.id-board > .id-top');
    if (anchor) { if (anchor.nextSibling !== extra) anchor.after(extra); } else if ($('id-body').nextSibling !== extra) $('id-body').after(extra);
  }
  function drawStory() {
    const inner = at.id ? story.markup() : null;
    if (inner === null) {
      if (sheet.open) sheet.close();
      if (!at.id) drawSheet('');
      return;
    }
    const scrolled = sheet.querySelector('.sheet-body')?.scrollTop ?? 0;
    const wrote = drawSheet(String(inner));
    if (!sheet.open) sheet.showModal();
    if (wrote) { const body = sheet.querySelector('.sheet-body'); if (body) body.scrollTop = scrolled; }
    if (storyOpen !== at.id) { storyOpen = at.id; sheet.querySelector('#sheet-h')?.focus(); }
  }

  // ---- reading ----
  async function readTopics() {
    try {
      const [topics, made] = await Promise.all([loadTopics(api), loadVideos(api).catch(() => null)]);
      if (!alive) return;
      loadedAt = Date.now();
      patch({ ...splitByLane(topics), error: null, ...(Array.isArray(made) ? { videos: made } : {}) });
    } catch (error) {
      if (alive && !data.topics) patch({ error });
    }
  }
  async function readRuns() {
    try {
      const runs = await loadRuns(api);
      if (!alive) return null;
      patch({ runs });
      return runs;
    } catch {
      if (alive && data.runs === undefined) patch({ runs: null });
      return null;
    }
  }
  function poll(after) {
    if (pollTimer !== null) return;
    pollTimer = timers.setTimeout(async () => {
      pollTimer = null;
      polls += 1;
      const runs = await readRuns();
      if (!alive) return;
      const last = runs?.[0];
      // after a press: the run that answers it is one that started after the press
      const answered = last && last.status !== 'running' && (!after || Date.parse(last.started_at) >= after);
      if (answered || polls >= POLLS) { researching = false; await readTopics(); redraw(); return; }
      poll(after);
    }, POLL_MS);
  }
  async function begin() {
    patch({ topics: null, error: null });
    loadSettings(api).then((a) => { if (alive) patch({ settings: a.settings }); }, () => {});
    loadDrafts(api).then((drafts) => { if (alive) patch({ drafts }); }, () => {});
    await readTopics();
    const runs = await readRuns();
    if (runs?.[0]?.status === 'running') poll(0);
    // asked for last: it reads every published video, and the stories must not wait for it
    // On a phone it would push the button from under his finger, so there it stands from the next visit on.
    if (alive) loadWorked(api).then((answers) => {
      said = workedLine(answers);
      if (alive && !matchMedia(NARROW).matches) patch({ worked: said });
    }, () => {});
  }
  async function lookForStories() {
    if (researching) return;
    researching = true;
    headSay = '';
    polls = 0;
    const pressed = Date.now() - 2_000;
    redraw();
    try {
      await runResearch(api);
      if (!alive) return;
      say(W.research.started);
      poll(pressed);
    } catch (err) {
      if (!alive) return;
      researching = false;
      headSay = fmt(W.research.startFailed, { why: `${err?.message ?? err}`.replace(/\.?$/, '.') });
      redraw();
    }
  }

  // ---- the address: views and the open story, without reading everything again ----
  function apply() {
    const parsed = parseHash(window.location.hash);
    if (parsed?.name !== 'ideas') return;
    const next = { view: viewOf(parsed.params), id: parsed.params.id ?? '' };
    const nextTab = tabs[next.view];
    const changed = nextTab !== tab;
    if (changed) { tab?.close?.(); tab = nextTab; asking = ''; }
    at = next;
    story.show(at.id);
    if (!at.id) { pushed = false; storyOpen = ''; }
    if (changed) tab.open?.();
    redraw();
  }
  function move(href) {
    if (href === window.location.hash) return;
    window.history.pushState(null, '', href);
    apply();
  }
  function openStory(id) {
    current = id;
    const href = `${storyHref(id)}${at.view === 'today' ? '' : `&view=${at.view}`}`;
    if (at.id) { window.history.replaceState(window.history.state, '', href); apply(); return; }
    pushed = true;
    move(href);
  }
  function closeStory() {
    const was = at.id;
    if (pushed) { pushed = false; window.history.back(); }
    else { window.history.replaceState(null, '', viewHref(at.view)); apply(); }
    if (sheet.open) sheet.close();
    window.setTimeout(() => { if (alive) focus(`title:${was}`); }, 0);
  }

  // ---- his presses ----
  /** "Later" slides the cutting up into its tab. The board has already moved on: this is a copy that fades away. */
  function flyToTab(id) {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const card = view.querySelector(`#id-body [data-story="${id}"]`);
    const to = view.querySelector('#id-tabs a[href="#/ideas?view=later"]')?.getBoundingClientRect();
    if (!card || !to) return;
    const from = card.getBoundingClientRect();
    const ghost = card.cloneNode(true);
    ghost.removeAttribute('data-story');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    ghost.classList.add('id-fly');
    Object.assign(ghost.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
    document.body.append(ghost);
    ghost.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(.12)`, opacity: 0.2 }], { duration: 260, easing: 'ease-in' })
      .finished.catch(() => {}).finally(() => ghost.remove());
  }
  const storyById = (id) => {
    const topic = [...(data.topics ?? []), ...data.offTopics].find((t) => t.id === id);
    return topic ? { id, title: topic.title } : null;
  };
  function takeOff(id, how, reason) {
    const found = storyById(id);
    if (!found) return;
    const fromSheet = at.id === id;
    const shownNow = [...view.querySelectorAll('#id-body [data-story]')].map((el) => el.dataset.story);
    const order = shownNow.includes(id) ? shownNow : board().order;
    const next = order[order.indexOf(id) + 1] ?? order[order.indexOf(id) - 1] ?? '';
    asking = '';
    if (how === 'later') { flyToTab(id); shelf.later(found); }
    else shelf.drop(found, reason);
    say(fmt(how === 'later' ? W.keptLater : W.dropped, { title: found.title }));
    if (fromSheet) closeStory();
    current = next;
    focusStory(next);
  }
  function press(act, el) {
    const id = el.dataset.id;
    if (act === 'make') make.press(id);
    else if (['later', 'drop', 'putback'].includes(act) && !once(act)) return;
    else if (act === 'later') takeOff(id, 'later');
    else if (act === 'nfm') { asking = asking === id ? '' : id; redraw(); if (asking) view.querySelector(`${at.id ? 'dialog ' : ''}.nfm button`)?.focus(); }
    else if (act === 'nfm-cancel') { asking = ''; redraw(); view.querySelector(`[data-act="nfm"][data-id="${id}"]`)?.focus(); }
    else if (act === 'drop') takeOff(id, 'drop', el.dataset.reason);
    else if (act === 'fail-close') shelf.closeFailed();
    else if (act === 'undo') { const done = shelf.undo(); if (done) { say(fmt(W.undone, { title: done.title })); current = done.id; focusStory(done.id); } }
    else if (act === 'retry') { patch({ error: null, topics: null }); begin(); }
    else if (act === 'research') lookForStories();
    else if (act === 'close') closeStory();
    else if (!(at.id && story.click(act, el))) tab.click?.(act, el);
  }

  const onClick = (ev) => {
    const link = ev.target.closest('a[href^="#/ideas"]');
    if (link && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey && ev.button === 0) {
      ev.preventDefault();
      const params = parseHash(link.getAttribute('href'))?.params;
      if (params?.id) openStory(params.id);
      else { if (sheet.open) sheet.close(); pushed = false; move(link.getAttribute('href')); }
      return;
    }
    if (ev.target === sheet) { closeStory(); return; } // a press beside the sheet
    const el = ev.target.closest('[data-act]');
    // a waiting button keeps the focus (aria-disabled) and does not answer a press
    if (el && !el.disabled && el.getAttribute('aria-disabled') !== 'true') press(el.dataset.act, el);
  };
  const onSubmit = (ev) => {
    const form = ev.target.closest('form[data-form]');
    if (!form) return;
    ev.preventDefault();
    const name = form.dataset.form;
    if (!(at.id && story.submit(name, form))) tab.submit?.(name, form);
  };
  const onInput = (ev) => { if (!(at.id && story.input(ev.target))) tab.input?.(ev.target); };
  const onFocus = (ev) => { const card = ev.target.closest?.('[data-story]'); if (card) current = card.dataset.story; };
  const onKey = (ev) => {
    if (at.view !== 'today' || !data.topics || ev.defaultPrevented) return;
    const active = document.activeElement;
    const key = boardKey(ev, { typing: Boolean(active?.matches?.(TYPING)), dialog: sheet.open || Boolean(active?.closest?.('.nfm')), onControl: Boolean(active?.matches?.(CONTROL)) });
    if (!key || (!view.contains(active) && active !== document.body)) return;
    const order = [...view.querySelectorAll('#id-body [data-story]')].map((el) => el.dataset.story);
    if (!order.length) return;
    ev.preventDefault();
    if (key === 'next' || key === 'previous') {
      current = stepId(order, order.includes(current) ? current : null, key === 'next' ? 1 : -1);
      view.querySelector(`#id-body [data-story="${current}"]`)?.focus();
      return;
    }
    if (!order.includes(current)) return;
    if (key === 'open') openStory(current);
    else if (key === 'make' && !videos().has(current)) make.press(current);
    else if (key === 'later') takeOff(current, 'later');
  };

  const listen = (target, type, handler) => target.addEventListener(type, handler, { signal: control.signal });
  listen(view, 'click', onClick);
  listen(view, 'submit', onSubmit);
  listen(view, 'input', onInput);
  listen(view, 'change', onInput);
  listen(view, 'focusin', onFocus);
  listen(document, 'keydown', onKey);
  listen(sheet, 'cancel', (ev) => { ev.preventDefault(); closeStory(); });
  listen(window, 'popstate', apply);
  listen(window, 'hashchange', apply);
  listen(window, 'storage', (ev) => { if (ev.key === LATER_KEY) shelf.reread(); });
  listen(window, 'online', () => { if (data.error) begin(); });
  listen(window, 'pagehide', () => shelf.flush({ keepalive: true }));
  // he comes back to this tab: another tab may have made or removed something
  listen(document, 'visibilitychange', () => { if (document.visibilityState === 'visible' && data.topics && Date.now() - loadedAt > STALE_MS) readTopics(); });
  apply();
  begin();

  return () => {
    shelf.flush(); // a removal still in its Undo time is sent now
    alive = false;
    control.abort();
    tab?.close?.();
    if (pollTimer !== null) timers.clearTimeout(pollTimer);
    if (sheet.open) sheet.close();
  };
}
