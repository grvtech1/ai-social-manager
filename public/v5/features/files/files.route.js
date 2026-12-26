// UI3 "Your files" (#/files?kind=&q=): everything he recorded, added or captured, as a drawer on the desk. One press lifts
// a file out: see or hear it, where it is used, his "I looked", and Delete where nothing uses it. Browser only: the rules
// are in files.model.js and add.model.js.
import { api } from '../../../v2/core/dom.js';
import { parseHash } from '../../../v2/core/route-parse.js';
import { leaveGuard } from '../../../v2/core/leave-guard.js';
import { guardUnsaved } from '../record/leave.js';
import { html } from '../../core/html.js';
import { createRedraw } from '../../core/redraw.js';
import { FILES as F } from '../../strings/en.files.js';
import { fmt } from '../../strings/en.js';
import { filesApi } from './files.api.js';
import { addressOf, findItem, nameOf, viewOfAddress, withItem, withMore } from './files.model.js';
import { dividersView, drawerView, failedView, foundText, headView, loadingView, searchView } from './files.view.js';
import { DIALOG, detailBodyView, detailHeadView, previewView } from './detail.view.js';
import { ADD_DIALOG } from './add.view.js';
import { createAdder } from './add.route.js';

const PAGE = html`<div class="wrap fl-page">${headView()}${searchView()}<div id="fl-tabs"></div><p class="fl-done" id="fl-done" hidden></p><p class="sr" id="fl-say" role="status"></p><div id="fl-body"></div>${DIALOG}${ADD_DIALOG}</div>`;
const CLOSED = Object.freeze({ id: '', played: false, shown: false, asking: false, busy: '', problem: '' });
const why = (err) => [err?.message, err?.hint].filter(Boolean).join(' ');

export async function mount(container, route) {
  container.innerHTML = String(PAGE);
  const $ = (id) => container.querySelector(`#${id}`);
  const page = container.querySelector('.fl-page');
  const dialog = $('fl-dlg');
  const calls = filesApi(api);
  const tabs = createRedraw($('fl-tabs'), document);
  const body = createRedraw($('fl-body'), document);
  const detail = createRedraw($('fl-dbody'), document);

  let alive = true;
  let view = viewOfAddress(route.params);
  let data = null;
  let failed = '';
  let shownKind = ''; // the kind the list in hand was read for
  let turn = 0; // the newest reading wins
  let reading = false; // no "Show more" of the old list while a new one is on its way
  let loadingMore = false;
  let timer = null;
  let ui = CLOSED;

  // A modal <dialog> makes the rest of the page silent for a screen reader, so the open one has its own live line.
  const say = (text) => { $(dialog.open ? 'fl-dsay' : 'fl-say').textContent = text; };
  const done = (text) => { $('fl-done').textContent = text; $('fl-done').hidden = !text; };
  const focusKey = (key) => container.querySelector(`[data-focus="${key}"]`)?.focus();

  function draw() {
    if (!alive) return;
    tabs(String(dividersView(data?.counts ?? null, view)));
    body(String(failed ? failedView(failed) : data && shownKind === view.kind ? drawerView(data, { ...view, loadingMore }) : loadingView()));
  }

  async function load({ announce = false } = {}) {
    const mine = ++turn;
    const asked = view;
    loadingMore = false;
    reading = true;
    try {
      const next = await calls.list(asked);
      if (!alive || mine !== turn) return false;
      reading = false;
      data = next;
      shownKind = asked.kind;
      failed = '';
      draw();
      if (announce) say(foundText(view.kind ? next.counts[view.kind] : next.total));
      return true;
    } catch (err) {
      if (!alive || mine !== turn) return false;
      reading = false;
      failed = why(err);
      draw();
      return false;
    }
  }

  async function more() {
    const group = data?.groups.find((g) => g.kind === view.kind);
    if (!group?.next || loadingMore || reading) return;
    const mine = turn;
    const had = group.items.length;
    loadingMore = true;
    draw();
    try {
      const next = await calls.list({ ...view, after: group.next });
      if (!alive || mine !== turn) return;
      data = withMore(data, next);
      loadingMore = false;
      draw();
      const items = data.groups.find((g) => g.kind === view.kind).items;
      if (items[had]) focusKey(`file:${items[had].id}`); // on to the first new one
    } catch (err) {
      if (!alive || mine !== turn) return;
      loadingMore = false;
      draw();
      done(fmt(F.failed, { why: why(err) }));
    }
  }

  // ---- one file, lifted out ----
  const current = () => findItem(data, ui.id);
  function drawDetail() {
    const item = current();
    if (item) detail(String(detailBodyView(item, ui)));
  }
  function patch(change) {
    ui = Object.freeze({ ...ui, ...change });
    drawDetail();
  }
  function openFile(id, words = '') {
    const item = findItem(data, id);
    if (!item) return;
    ui = Object.freeze({ ...CLOSED, id });
    $('fl-dhead').innerHTML = String(detailHeadView(item));
    $('fl-preview').innerHTML = String(previewView(item));
    $('fl-preview').className = `fl-preview is-${item.kind}`;
    drawDetail();
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('[data-act="close"]').focus();
    if (words) say(words);
  }
  function closeFile() {
    const { id } = ui;
    ui = CLOSED;
    $('fl-preview').textContent = ''; // a playing sound stops with it
    if (dialog.open) dialog.close();
    focusKey(`file:${id}`);
  }

  async function looked() {
    const item = current();
    if (!item || ui.busy) return;
    patch({ busy: 'looked', problem: '' });
    try {
      await calls.looked(item.id);
      if (!alive) return;
      data = withItem(data, item.id, { checked: true });
      draw();
      if (ui.id === item.id) { patch({ busy: '' }); dialog.querySelector('[data-act="close"]').focus(); }
      say(fmt(F.look.said, { name: nameOf(item) }));
    } catch (err) {
      if (alive && ui.id === item.id) patch({ busy: '', problem: fmt(F.look.failed, { why: why(err) }) });
    }
  }

  async function remove() {
    const item = current();
    if (!item || ui.busy) return;
    patch({ busy: 'delete', problem: '' });
    try {
      await calls.remove(item.id);
      if (!alive) return;
      if (ui.id === item.id) closeFile(); // he may have closed it and lifted another one meanwhile
      data = withItem(data, item.id, null);
      draw();
      const words = fmt(F.del.done, { name: nameOf(item) });
      done(words);
      say(words);
      $('fl-done').setAttribute('tabindex', '-1');
      $('fl-done').focus();
    } catch (err) {
      if (!alive) return;
      const problem = fmt(F.del.failed, { why: why(err) });
      if (await load() && alive && findItem(data, item.id) && ui.id === item.id) patch({ busy: '', asking: false, problem }); // something began to use it meanwhile: the sheet shows where
      else if (alive) done(problem);
    }
  }

  // ---- adding ----
  async function added(id, { last, name }) {
    if (!last) { await load(); return; }
    if (view.q || view.kind) { // the new file must be on screen
      view = { kind: '', q: '' };
      $('fl-q').value = '';
      window.history.replaceState(null, '', addressOf(view));
    }
    if (!await load() || !alive) return;
    const item = findItem(data, id);
    const words = item?.needsLook ? F.adding.lookNow : fmt(F.adding.done, { name });
    done(words);
    if (item?.needsLook) openFile(id, words);
    else focusKey(`file:${id}`);
  }
  const adder = createAdder({ page, dialog: $('fl-adddlg'), calls, say, added });

  // ---- presses ----
  page.addEventListener('click', (ev) => {
    const open = ev.target.closest('[data-open]');
    if (open) { done(''); openFile(open.dataset.open); return; }
    const act = ev.target.closest('[data-act]');
    if (!act || act.getAttribute('aria-disabled') === 'true') return;
    const name = act.dataset.act;
    if (name === 'add') { done(''); adder.choose(); } else if (name === 'close') closeFile(); else if (name === 'more') more(); else if (name === 'retry') { failed = ''; data = null; draw(); load(); }
    else if (name === 'clear') { $('fl-q').value = ''; setView({ ...view, q: '' }); $('fl-q').focus(); } else if (name === 'looked') looked(); else if (name === 'ask-delete') { patch({ asking: true, problem: '' }); dialog.querySelector('[data-act="keep"]').focus(); }
    else if (name === 'keep') { patch({ asking: false }); dialog.querySelector('[data-act="ask-delete"]').focus(); } else if (name === 'delete') remove();
  });
  // He has had it in front of him: the player ran, or the picture came up.
  $('fl-preview').addEventListener('play', () => patch({ played: true }), true);
  $('fl-preview').addEventListener('load', () => patch({ shown: true }), true);
  dialog.addEventListener('cancel', (ev) => { ev.preventDefault(); closeFile(); });
  dialog.addEventListener('click', (ev) => { if (ev.target === dialog) closeFile(); }); // a press on the desk around it

  function setView(next) {
    view = next;
    window.history.replaceState(null, '', addressOf(view));
    draw();
    load({ announce: true });
  }
  const form = container.querySelector('.fl-search');
  form.addEventListener('submit', (ev) => { ev.preventDefault(); clearTimeout(timer); setView({ ...view, q: $('fl-q').value.trim() }); });
  $('fl-q').addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => setView({ ...view, q: $('fl-q').value.trim() }), 250);
  });

  // One page for every #/files address: a divider or Back changes what the drawer shows, not the page.
  function onHash() {
    const at = parseHash(window.location.hash);
    if (!at || at.name !== 'files') return;
    const next = viewOfAddress(at.params);
    if (next.kind === view.kind && next.q === view.q) return;
    if (ui.id) closeFile();
    view = next;
    $('fl-q').value = view.q;
    done('');
    draw();
    load({ announce: true });
  }
  window.addEventListener('hashchange', onHash);
  const unguard = guardUnsaved({ register: leaveGuard.set, count: () => (adder.busy() ? 1 : 0), ask: () => window.confirm(F.adding.leave), win: window });

  $('fl-q').value = view.q;
  draw();
  load();

  return () => {
    alive = false;
    clearTimeout(timer);
    window.removeEventListener('hashchange', onHash);
    unguard();
    adder.destroy();
    if (dialog.open) dialog.close();
  };
}
