// R4-V2 P4-B2: the Videos route (#/videos, #/videos/<id>?tab=). On a wide screen the list and the chosen video sit side by side
// (J and K move the selection and the address); on a phone the list and the video are two screens with a back link (layout.css, by
// container width). Every number is the data core's (videos.api.js loadVideos); the page keeps its own state in one object that is
// replaced, never edited. The address is rewritten with replaceState (no history entry, no route change, pp-tabs does the same).
// The video page (player, tabs, fields), the toast and the publish sheet load on first use, so the list alone stays small on a phone.
import { html, mount, state as v1 } from '../../core/dom.js';
import { announce } from '../../core/a11y.js';
import { parseHash, formatHash } from '../../core/route-parse.js';
import { isTyping } from '../../core/keys.js';
import { STRINGS } from '../../strings/en.js';
import { fmt, plural, icon, bindDisabledGuard } from '../../ui/button.js';
import { pageHeader } from '../../ui/page-header.js';
import { loading, error as errorBox, announceError } from '../../ui/state.js';
import * as data from './videos.api.js';
import { viewsByVideo } from './numbers.model.js';
import { renderList, renderRecent, chipsHtml, filterChipHtml, toolbarHtml } from './list.view.js';
import { scheduleHtml } from './schedule.view.js';
import { actionInput, videoActions, TOOL_IDS } from './actions.model.js';
import { isNoVoiceStatus } from './no-voice.model.js';
import { isLaptopHost } from '../../shared/laptop-host.js';
import { tickKey, screensKey } from './qc-accept.model.js';
import { manualKey } from './approve.model.js';
import { publishContext } from './publishing.model.js';
import { failText } from '../../core/request.js';

const T = STRINGS.videos;
const SEARCH_MS = 200;
const ATTACH_TRIES = 20;
const ATTACH_MS = 25;
const TWO_PANES_REM = 48; // the same width as layout.css's `@container vwrap (max-width: 47.99rem)`
const PHONE = '(max-width: 47.99rem)';
const OVERLAY = 'dialog[open], [role="dialog"][aria-modal="true"], .prompter, [data-keys="off"]';

const frame = (view) => html`${pageHeader({ strip: T.stripLoading, title: T.title, accentWord: T.accent })}<div class="vwrap"><div class="vids"><div class="vpane">${toolbarHtml({ view })}<div id="vfilter"></div><div id="vlist" aria-busy="true">${loading({ shape: 'list' })}</div></div><article class="vdetail" id="vdetail" aria-label="${T.detail.details}"></article></div></div>`;
const whyOf = (err) => [err?.message, err?.hint].filter(Boolean).join(' ');
const sigOf = (video) => [video.state, video.updatedAt, video.jobs.map((j) => j.status).join(), video.posts.map((p) => `${p.state}${p.manualCheck ? '!' : ''}${p.checking ? '~' : ''}`).join()].join('|'); // a manual check opens or runs with no change of state

function createPage(pageEl, addr) {
  const $ = (sel) => pageEl.querySelector(sel);
  const rowEl = (id) => [...pageEl.querySelectorAll('[data-jk]')].find((r) => r.dataset.jk === id) ?? null;
  const videos = () => st.snap?.snapshot?.videos ?? [];
  const phone = () => globalThis.matchMedia?.(PHONE)?.matches === true;
  const twoPane = () => {
    const rem = parseFloat(globalThis.getComputedStyle(globalThis.document.documentElement).fontSize) || 16;
    return ($('.vwrap')?.clientWidth ?? 0) >= TWO_PANES_REM * rem;
  };
  let st = { addr, view: addr.view, query: '', selected: addr.id, snap: null, views: null, ids: [], listHtml: '', showAllLive: false, showAllRecord: false, showAllRecent: false, filterHtml: null, actsHtml: null, gen: 0, shownId: null, sig: '', detail: null, model: null, ctl: null, off: null, alive: true, ticks: new Map(), accepts: new Map(), screens: new Map() };
  const patch = (part) => { st = { ...st, ...part }; };
  let searchTimer = null;

  const ticksOf = (d) => {
    const entry = st.ticks.get(d.item.id);
    return entry?.key === manualKey(d) ? entry.checks : new Set();
  };
  // His one "I watched this version" tick per video, kept as the key of what it was given for (qc-accept.model.js tickKey).
  const acceptOf = (id) => st.accepts.get(id) ?? '';
  // His boxes for the flagged screens per video: { key: what they were ticked for (qc-accept.model.js screensKey), groups }.
  const screensOf = (id) => st.screens.get(id) ?? { key: '', groups: [] };
  function writeAddress({ rest, params = {} } = {}) {
    const here = parseHash(globalThis.location.hash);
    if (!here) return;
    const merged = Object.entries({ ...here.params, ...params }).filter(([, v]) => v !== null && v !== undefined);
    globalThis.history.replaceState(null, '', formatHash({ name: here.name, rest: rest ?? here.rest, params: Object.fromEntries(merged) }));
  }

  // ---------- the list ----------
  function listOut(now) {
    const { snapshot } = st.snap;
    const common = { videos: videos(), views: st.views, selectedId: st.selected, query: st.query, stage: st.addr.stage, phone: phone(), now, tz: v1.tz };
    if (st.view === 'schedule') return { html: scheduleHtml(data.scheduleSlots(videos(), { now, tz: v1.tz, time: v1.settings?.publishing?.postTimes?.youtube ?? '18:30' })), total: 0, ids: [] };
    if (st.view === 'stage') return renderList({ ...common, showAllLive: st.showAllLive, showAllRecord: st.showAllRecord, live: data.liveHeader({ snapshot, query: st.query, stage: st.addr.stage }) });
    return renderRecent({ ...common, show: st.addr.show, showAll: st.showAllRecent });
  }
  // Only the chosen row changed (J, K, a click): the rows and their pictures stay, only aria-current moves. Rebuilding every row here
  // made each key press load and decode the pictures again. A list that is not on the page yet is drawn in full.
  const sameRows = (a, b) => a.replace(/ aria-current="true"/g, '') === b.replace(/ aria-current="true"/g, '');
  function markSelected(el) {
    const rows = [...el.querySelectorAll('[data-jk]')];
    if (!rows.length) return false;
    rows.forEach((r) => { if (r.dataset.jk === st.selected) r.setAttribute('aria-current', 'true'); else r.removeAttribute('aria-current'); });
    return true;
  }
  function drawList({ say = false } = {}) {
    if (!st.snap?.snapshot) return;
    const el = $('#vlist');
    const schedule = st.view === 'schedule';
    const out = listOut(Date.now());
    el.setAttribute('aria-busy', 'false');
    const text = String(out.html);
    if (text !== st.listHtml && !(st.listHtml && sameRows(text, st.listHtml) && markSelected(el))) {
      const kept = pageEl.contains(globalThis.document.activeElement) ? globalThis.document.activeElement.closest?.('[data-jk]')?.dataset.jk : null;
      mount(el, out.html);
      if (kept) rowEl(kept)?.focus({ preventScroll: true });
    }
    const stage = schedule ? null : st.addr.stage;
    const chips = st.view === 'recent' ? chipsHtml(data.chipCounts(st.snap.snapshot), { show: st.addr.show, stage }) : '';
    const filter = String(html`${chips}${filterChipHtml({ stage, n: stage ? st.snap.snapshot.counts[stage] : 0 })}`);
    if (filter !== st.filterHtml) mount($('#vfilter'), filter); // a focused chip keeps its focus when nothing on it changed
    patch({ listHtml: text, filterHtml: filter, ids: out.ids });
    if (say && !schedule) announce('polite', data.searchSummary(out.total));
  }

  function drawStrip() {
    const strip = $('.page-head .strip');
    if (strip) strip.textContent = data.stripText(st.snap.snapshot);
  }

  // ---------- one video ----------
  const dropCtl = () => { st.ctl?.destroy(); patch({ ctl: null, shownId: null }); };

  const laptop = () => isLaptopHost(globalThis.location?.hostname);
  function paintDetail(d, video, view, acts) {
    const id = d.item.id;
    const base = data.buildDetailModel(d, video, { now: Date.now(), tz: v1.tz, ticked: ticksOf(d), tickedKey: acceptOf(id), screens: screensOf(id), workerPaused: data.isWorkerPaused(st.snap.snapshot), enabledPlatforms: v1.settings?.publishing?.platforms });
    const model = Object.freeze({ ...base, actions: videoActions(actionInput(d, video, { laptop: laptop(), noVoice: isNoVoiceStatus(base.status) })) });
    const key = data.mediaKey(d);
    if (st.ctl && st.shownId === id && st.mediaKey === key) { // the same video file: the status and the words change, the player and the tab strip stay
      st.ctl.update(model, d);
      repaintActions(acts, model);
      patch({ detail: d, model, sig: sigOf(video) });
      return;
    }
    const el = $('#vdetail');
    dropCtl();
    mount(el, view.detailHtml(model));
    const onTick = (check, on) => {
      if (st.shownId !== id || !st.detail) return;
      const key = manualKey(st.detail);
      if (!key) return;
      const checks = new Set(ticksOf(st.detail));
      if (on) checks.add(check); else checks.delete(check);
      patch({ ticks: new Map(st.ticks).set(id, { key, checks }) });
    };
    // His one tick and his screen boxes (qc-accept.model.js): kept under the key of what they were given for, then the page is drawn again.
    const onAccept = (on) => {
      if (st.shownId !== id || !st.detail) return;
      patch({ accepts: new Map(st.accepts).set(id, on ? tickKey(st.detail) : '') });
      paintDetail(st.detail, videos().find((v) => v.id === id) ?? video, view, acts);
      announce('polite', on ? T.accept.said : T.accept.unsaid);
    };
    const onScreen = (screen, on) => {
      if (st.shownId !== id || !st.detail) return;
      const now = screensKey(st.detail);
      const was = screensOf(id);
      const kept = was.key === now ? was.groups.filter((g) => g !== screen) : [];
      patch({ screens: new Map(st.screens).set(id, { key: now, groups: on ? [...kept, screen] : kept }) });
      paintDetail(st.detail, videos().find((v) => v.id === id) ?? video, view, acts);
      announce('polite', on ? T.privacy.said : T.privacy.unsaid);
    };
    patch({ detail: d, model, shownId: id, mediaKey: key, sig: sigOf(video), ctl: view.mountDetail(el, model, { tab: st.addr.tab, fresh: st.shownId !== id, detail: d, refresh: () => drawDetail(true), onTick, onAccept, onScreen, fbNeedsReview: Boolean(d.urls?.fbNeedsReview), fbUrl: d.urls?.fb ?? null, approveFbCut: data.approveFbCut, onFbDone: () => data.reloadVideo(d.item.id) }) });
    patch({ actsHtml: String(acts.actionsHtml(model)) });
  }
  // A change of state on the same video (it was rejected, it went live) changes which actions apply: the panel is drawn again, focus kept
  // on the button he was on, or on the first button of the panel when his button is gone.
  function repaintActions(acts, model) {
    const next = String(acts.actionsHtml(model));
    if (next === st.actsHtml) return;
    const doc = globalThis.document;
    const old = $('#vdetail .vd-acts');
    const had = old?.contains(doc.activeElement) ? doc.activeElement.dataset.action : null;
    const holder = doc.createElement('div');
    mount(holder, next);
    const fresh = holder.firstElementChild;
    if (old && fresh) old.replaceWith(fresh); else if (old) old.remove(); else if (fresh) $('#vdetail .vd-tools')?.append(fresh);
    patch({ actsHtml: next });
    if (had) (fresh?.querySelector(`[data-action="${had}"]`) ?? fresh?.querySelector('.btn') ?? $('#vdetail .vd-title'))?.focus?.();
  }

  // The Numbers block (what each platform says about this video). Extra to the page: if the numbers cannot be read the page is as it was.
  async function paintNumbers(id, gen) {
    try {
      const [why, { numbersModel }, { numbersHtml }] = await Promise.all([data.loadNumbers().catch(() => null), import('./numbers.model.js'), import('./numbers.view.js')]);
      const slot = $('#vdetail [data-slot="numbers"]');
      if (!slot || !st.alive || st.gen !== gen || st.selected !== id) return;
      mount(slot, numbersHtml(numbersModel(why, id)));
    } catch (err) {
      console.error('The numbers did not draw', err);
    }
  }

  async function drawDetail(fresh = false) {
    const id = st.selected;
    const el = $('#vdetail');
    $('.vids').classList.toggle('show-detail', Boolean(st.addr.id));
    if (!id) { dropCtl(); mount(el, ''); return; }
    const video = videos().find((v) => v.id === id);
    if (!video) { dropCtl(); mount(el, errorBox({ what: T.errors.missing })); return; }
    const gen = st.gen + 1;
    patch({ gen });
    if (st.shownId !== id) { dropCtl(); mount(el, loading({ shape: 'page' })); }
    if (fresh) data.dropDetail(id);
    try {
      const [d, view, acts] = await Promise.all([data.loadDetail(id), import('./detail.view.js'), import('./actions.view.js')]);
      if (st.alive && st.gen === gen) { paintDetail(d, video, view, acts); paintNumbers(id, gen); }
    } catch (err) {
      if (err?.name === 'AbortError' || !st.alive || st.gen !== gen) return;
      console.error('The video page did not draw', err);
      dropCtl();
      mount(el, errorBox({ what: failText(err, T.errors.detail), retryAction: 'retry-load' }));
      announceError(failText(err, T.errors.detail));
    }
  }

  // ---------- loading and live updates ----------
  // The view counts beside the platform chips ("YT 1.3K"). Extra to the list: if the numbers cannot be read the chips stay plain.
  async function loadListViews() {
    try {
      const why = await data.loadNumbers().catch(() => null);
      if (!st.alive || !why) return;
      patch({ views: viewsByVideo(why) });
      drawList();
    } catch (err) {
      console.error('The view counts did not draw', err);
    }
  }
  const openFirstIfWide = () => { if (!st.alive || st.selected || st.view === 'schedule' || !st.snap || !twoPane() || !st.ids.length) return false; patch({ selected: st.ids[0] }); drawList(); return true; };
  async function start({ force = false } = {}) {
    const first = await data.loadVideos({ force });
    // the router attaches this page just after render() returns: layout is measured only once it is on the page (a bounded wait)
    for (let tries = 0; tries < ATTACH_TRIES && st.alive && !pageEl.isConnected; tries += 1) await new Promise((r) => globalThis.setTimeout(r, ATTACH_MS));
    if (!st.alive) return;
    if (!first.snapshot) {
      mount($('#vlist'), errorBox({ what: T.errors.list, retryAction: 'retry-load' }));
      announceError(T.errors.list);
      return;
    }
    patch({ snap: first });
    drawStrip();
    drawList();
    loadListViews();
    openFirstIfWide(); // two panes, nothing chosen (also a window made wide later, Hallmark 26 Nov): the newest fills the right pane, no id in the address
    await drawDetail(force);
    if (!st.off) patch({ off: data.onVideosChange(onStore) });
  }

  function onStore(next) {
    if (!next.snapshot || !st.alive) return;
    patch({ snap: next });
    drawStrip();
    drawList();
    const video = videos().find((v) => v.id === st.selected);
    if (st.selected && (!video || sigOf(video) !== st.sig)) drawDetail(true);
  }

  // ---------- J and K ----------
  function pick(id) {
    patch({ selected: id });
    writeAddress({ rest: [id] });
    drawList();
    rowEl(id)?.focus();
    drawDetail();
  }
  function onKey(ev) {
    const key = String(ev.key).toLowerCase();
    if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey || (key !== 'j' && key !== 'k')) return;
    const doc = globalThis.document;
    if (isTyping(ev.target) || doc.querySelector(OVERLAY) || doc.documentElement.dataset.singleKeys === 'off') return;
    const at = doc.activeElement?.closest?.('[data-jk]')?.dataset.jk ?? st.selected;
    const next = data.moveSelection(st.ids, at, key === 'j' ? 1 : -1);
    if (!next) return;
    ev.preventDefault();
    if (twoPane()) pick(next);
    else rowEl(next)?.focus();
  }

  // ---------- actions ----------
  async function busy(btn, work, failed = T.errors.action) {
    btn.setAttribute('aria-busy', 'true');
    const old = $('#vdetail [data-slot="error"]');
    if (old) mount(old, ''); // an earlier failure is gone once he tries again
    try {
      await work();
    } catch (err) {
      (await import('./detail.view.js')).showActionError($('#vdetail'), failText(err, fmt(failed, { why: whyOf(err) })));
    } finally {
      btn.removeAttribute('aria-busy');
    }
  }
  /** Change time: the dialog moves every scheduled post of this video; the page reads the video again after a change. Undo moves them back. */
  async function reschedule(btn) {
    if (!v1.settings?.publishing) throw new Error(STRINGS.errors.settings);
    const { detail: d } = st;
    const at = data.scheduledMs(videos().find((v) => v.id === d.item.id));
    const tz = v1.settings.publishing.timezone;
    const before = at === null ? null : data.localParts(at, tz);
    const back = () => busy(btn, async () => { await (await import('./actions.api.js')).moveBack(d.item.id, before); await toast(T.acts.moved.back); });
    const said = (text) => toast(text, before ? { undo: { label: T.acts.undo, onUndo: back }, announce: fmt(T.acts.undoSaid, { text }) } : {});
    const { openReschedule } = await import('./reschedule.dialog.js');
    const sheet = openReschedule({
      video: { id: d.item.id, title: d.item.title }, scheduledAt: d.item.scheduled_at ?? (at === null ? null : new Date(at).toISOString()),
      tz, defaultTime: v1.settings.publishing.postTimes?.youtube ?? '18:30',
    }, { toast: said });
    if (await sheet.closed) await data.reloadVideo(d.item.id);
  }
  /** One action of the video page (actions.view.js): a button of the tools panel, or of the status box. */
  async function runAct(id, opener) {
    const acts = await import('./actions.view.js');
    const d = st.detail;
    const video = videos().find((v) => v.id === d?.item.id);
    if (!d || !video) return;
    const input = actionInput(d, video, { laptop: laptop(), noVoice: isNoVoiceStatus(st.model?.status) });
    await acts.runAction(id, {
      id: d.item.id, item: d.item, pkg: d.version?.package, input, actions: videoActions(input), doc: globalThis.document, opener, toast,
      reload: () => data.reloadVideo(d.item.id), go: (hash) => { globalThis.location.hash = hash; }, guard: (work) => busy(opener, work), status: st.model?.status,
    });
  }
  async function publish({ remaining = false } = {}) {
    if (!v1.settings?.publishing) throw new Error(STRINGS.errors.settings); // the sheet needs the publishing settings the shell loads
    const { detail: d, model } = st;
    const video = videos().find((v) => v.id === d.item.id);
    const [{ openPublish }, inputs] = await Promise.all([import('../../shared/publish-sheet.js'), data.loadPublishInputs()]);
    const sheet = openPublish({
      video: { id: d.item.id, title: d.item.title, targetPlatforms: video.targets, ...publishContext(d, video, model.destinations), onlyPlatforms: remaining ? model.remainingPlatforms : null, plannedAt: d.item.scheduled_at ?? null, durationS: d.render?.duration_s ?? null, fbReady: Boolean(d.urls?.fb), fbNeedsReview: Boolean(d.urls?.fbNeedsReview) },
      accounts: inputs.accounts, settings: v1.settings, posts: inputs.posts, requireApproval: true,
    });
    if (await sheet.closed) await data.reloadVideo(d.item.id);
  }
  // recording mode is its own page (features/record); the older recorder window is not opened from here any more
  const record = () => { globalThis.location.hash = `#/record/${encodeURIComponent(st.detail.item.id)}`; };
  const toast = async (message, options) => (await import('../../ui/pp-toast-region.js')).toast(message, options);
  const fix = (send, said) => async () => { await send(); await toast(said); };
  const showMore = (flag) => () => { const before = st.ids.length; patch({ [flag]: true }); drawList(); rowEl(st.ids[before])?.focus(); };
  const actions = {
    'all-live': showMore('showAllLive'),
    'all-record': showMore('showAllRecord'),
    'all-recent': showMore('showAllRecent'),
    'clear-search': () => { const input = $('#vsearch'); input.value = ''; patch({ query: '' }); drawList(); input.focus(); },
    'retry-load': () => start({ force: true }),
    'open-checks': () => st.ctl?.openChecks(),
    approve: (b) => busy(b, async () => { await data.approveVideo(st.detail, acceptOf(st.detail.item.id), screensOf(st.detail.item.id), ticksOf(st.detail)); await toast(T.approved.toast, { announce: T.approved.said }); }, T.errors.approve),
    publish: (b) => busy(b, publish, T.publish.failed),
    'publish-remaining': (b) => busy(b, () => publish({ remaining: true }), T.publish.failed),
    reschedule: (b) => busy(b, () => reschedule(b), T.reschedule.openFailed),
    ...Object.fromEntries(TOOL_IDS.map((id) => [`act-${id}`, (b) => busy(b, () => runAct(id, b))])), // every button of the tools panel
    'manual-check-link': (b) => busy(b, () => runAct('manual-check-link', b)), 'manual-check-retry': (b) => busy(b, () => runAct('manual-check-retry', b)), 'manual-check-close': (b) => busy(b, () => runAct('manual-check-close', b)),
    record: (b) => busy(b, record),
    'catch-up': (b) => busy(b, fix(async () => (await import('./catch-up.api.js')).catchUpPost(st.selected, b.dataset.post, b.dataset.key, b), T.done.catchUp), T.destinations.catchUp.failed),
    'retry-post': (b) => busy(b, fix(() => data.retryPost(st.selected, st.model.status.primary.postId), T.done.retry)),
    'retry-render': (b) => busy(b, async () => { if (await (await import('./finished.confirm.js')).mayReplace(st.detail, b)) await fix(() => data.regenerate(st.selected, 'render'), T.done.render)(); }),
    'make-fb': (b) => busy(b, fix(() => data.makeFacebookVersion(st.selected), T.done.fb)),
    'confirm-source': (b) => busy(b, fix(() => data.confirmSource(st.selected, b.dataset.source), T.accept.sourceDone)),
  };

  function wire() {
    bindDisabledGuard(pageEl);
    pageEl.addEventListener('click', (ev) => {
      // A plain click on a row beside the open video works like J and K: the address changes without a route change. As a link it went
      // through the router, which built the whole page again (the list blinked and lost its place). A new tab (Ctrl, middle) stays a link.
      const row = ev.target.closest?.('a.vrow[data-jk]');
      if (row && twoPane() && ev.button === 0 && !(ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey)) { ev.preventDefault(); pick(row.dataset.jk); return; }
      const btn = ev.target.closest?.('[data-action]');
      const mine = btn && !btn.closest('.pp-tabs__panel[data-tab="takes"]'); // the v1 Takes panel keeps its own buttons
      const run = mine && btn.getAttribute('aria-busy') !== 'true' && btn.getAttribute('aria-disabled') !== 'true' ? actions[btn.dataset.action] : null;
      if (!run) return;
      ev.preventDefault();
      run(btn);
    });
    pageEl.addEventListener('input', (ev) => {
      if (ev.target.id !== 'vsearch') return;
      globalThis.clearTimeout(searchTimer);
      searchTimer = globalThis.setTimeout(() => { patch({ query: ev.target.value }); drawList({ say: true }); }, SEARCH_MS);
    });
    pageEl.addEventListener('change', (ev) => {
      if (ev.target.name !== 'vview') return;
      const view = ['stage', 'schedule'].includes(ev.target.value) ? ev.target.value : 'recent';
      patch({ view, listHtml: '' });
      writeAddress({ params: { view: view === 'recent' ? null : view } });
      drawList();
    });
    // A picture that cannot be loaded (moved or deleted since the list was read) becomes the calm placeholder, never a broken image.
    pageEl.addEventListener('error', (ev) => {
      const img = ev.target;
      const box = img?.tagName === 'IMG' ? img.closest?.('.vthumb') : null;
      if (!box) return;
      box.classList.add('vthumb-none');
      box.setAttribute('aria-hidden', 'true');
      mount(box, icon('film'));
    }, true);
    globalThis.document.addEventListener('keydown', onKey); if (globalThis.ResizeObserver) { patch({ widthWatch: new globalThis.ResizeObserver(() => { if (openFirstIfWide()) drawDetail(); }) }); const wrap = $('.vwrap'); if (wrap) st.widthWatch.observe(wrap); }
  }

  function destroy() {
    patch({ alive: false });
    globalThis.clearTimeout(searchTimer);
    globalThis.document.removeEventListener('keydown', onKey);
    st.off?.(); st.widthWatch?.disconnect();
    st.ctl?.destroy();
  }
  mount(pageEl, frame(addr.view));
  wire();
  return { start, destroy };
}

/** render(pageEl, rest, params): called by the router with a container of its own (use pageEl.querySelector only). */
export function render(pageEl, rest, params) {
  const page = createPage(pageEl, data.parseAddress(rest, params));
  page.start().catch((err) => console.error('The Videos page did not load', err));
  return { destroy: page.destroy };
}
