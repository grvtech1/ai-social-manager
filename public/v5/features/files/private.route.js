// UI3 "Your files": the wiring of the private text <dialog>. Browser only: the rules are private.model.js. While the app is
// looking through the recording it asks again every few seconds; an answer it cannot read is never taken as "all clear".
import { PRIVATE as P } from '../../strings/en.files-more.js';
import { fmt } from '../../strings/en.js';
import { createRedraw } from '../../core/redraw.js';
import { changesOf, copyOf, itemsOf, verdictOf, verdictText } from './private.model.js';
import { scanBodyView, scanHeadView, scanVideoView } from './private.view.js';
import { nameOf } from './files.model.js';

export const POLL_MS = 3000;
const why = (err) => [err?.message, err?.hint].filter(Boolean).join(' ');
const fresh = () => ({ picked: new Set(), at: '', busy: '', problem: '', failed: '' });

/** deps = { dialog (PRIVATE_DIALOG in the page), calls, closed(), doc, win }. Returns { open(item), destroy() }. */
export function createPrivateSheet({ dialog, calls, closed, doc = document, win = window }) {
  const $ = (id) => dialog.querySelector(`#${id}`);
  const body = createRedraw($('fl-scanbody'), doc);
  let item = null;
  let answer = null;
  let ui = fresh();
  let playing = null; // the address in the player
  let timer = null;
  let turn = 0;

  const say = (text) => { $('fl-scansay').textContent = text; };
  const draw = () => body(String(scanBodyView(answer, ui, item.usedIn)));
  const patch = (change) => { ui = { ...ui, ...change }; draw(); };

  function drawVideo() {
    if (!answer) return;
    const { src, caption } = copyOf(answer, item.url);
    $('fl-scancap').textContent = caption;
    if (src === playing) return;
    playing = src;
    $('fl-scanvideo').innerHTML = String(scanVideoView(src));
  }

  async function load() {
    win.clearTimeout(timer);
    turn += 1;
    const mine = turn;
    const id = item.id;
    try {
      const next = await calls.screen(id);
      if (mine !== turn) return;
      const before = answer ? verdictOf(answer).code : '';
      answer = next;
      const verdict = verdictOf(answer);
      // A tick on a list that is being made again says nothing any more.
      if (verdict.code === 'running') ui = { ...ui, picked: new Set() };
      ui = { ...ui, failed: '' };
      drawVideo();
      draw();
      if (verdict.code !== before) say(verdictText(verdict));
      if (verdict.code === 'running') timer = win.setTimeout(load, POLL_MS);
    } catch (err) {
      if (mine !== turn) return;
      answer = null;
      patch({ failed: why(err) });
    }
  }

  function see(id) {
    const found = itemsOf(answer).find((it) => it.id === id);
    const video = $('fl-scanvideo').querySelector('video');
    if (!found || !video) return;
    const jump = () => { video.pause(); video.currentTime = found.t0 + 0.05; };
    if (video.readyState) jump(); else video.addEventListener('loadedmetadata', jump, { once: true });
    patch({ at: id });
  }

  async function send(keep) {
    const chosen = changesOf(itemsOf(answer), ui.picked, keep);
    if (!chosen.length || ui.busy) return;
    const mine = item.id;
    const at = answer.screen?.at; // the look this list is from
    patch({ busy: 'send', problem: '' });
    let done = 0;
    let problem = '';
    let renumbered = false;
    for (const one of chosen) {
      // One after the other: the server keeps one list of his choices.
      try {
        await calls.keep(mine, one.id, keep, at);
        done += 1;
      } catch (err) {
        problem = fmt(P.sendFailed, { done, n: chosen.length, why: why(err) });
        renumbered = err?.status === 409;
        break;
      }
    }
    if (item?.id !== mine) return;
    // After a new look the numbers name other things: nothing stays ticked.
    ui = { ...ui, busy: '', problem, picked: new Set(renumbered ? [] : chosen.slice(done).map((one) => one.id)) };
    await load();
    if (item?.id === mine && done) say(problem || P.sent);
  }

  async function scan() {
    if (ui.busy) return;
    const mine = item.id;
    patch({ busy: 'scan', problem: '' });
    let problem = '';
    try {
      await calls.scan(mine);
    } catch (err) {
      problem = fmt(P.scanFailed, { why: why(err) });
    }
    if (item?.id !== mine) return;
    ui = { ...ui, busy: '', problem };
    await load();
    if (item?.id === mine && !problem) say(P.started);
  }

  function close() {
    if (!item) return;
    turn += 1;
    win.clearTimeout(timer);
    item = null;
    answer = null;
    playing = null;
    $('fl-scanvideo').textContent = '';
    if (dialog.open) dialog.close();
  }
  const leave = () => { close(); closed(); };

  function open(next) {
    close();
    item = next;
    ui = fresh();
    $('fl-scanhead').innerHTML = String(scanHeadView(nameOf(next)));
    $('fl-scancap').textContent = '';
    say('');
    draw();
    dialog.showModal();
    dialog.querySelector('[data-scan="close"]').focus();
    load();
  }

  dialog.addEventListener('click', (ev) => {
    if (ev.target === dialog) { leave(); return; }
    const shown = ev.target.closest('[data-see]');
    if (shown) { see(shown.dataset.see); return; }
    const press = ev.target.closest('[data-scan]');
    if (!press || press.getAttribute('aria-disabled') === 'true') return;
    const act = press.dataset.scan;
    if (act === 'close') leave();
    else if (act === 'retry') { ui = { ...ui, failed: '' }; draw(); load(); }
    else if (act === 'show') send(true);
    else if (act === 'hide') send(false);
    else if (act === 'scan') scan();
  });
  dialog.addEventListener('change', (ev) => {
    const id = ev.target.dataset?.pick;
    if (!id) return;
    const picked = new Set(ui.picked);
    if (ev.target.checked) picked.add(id); else picked.delete(id);
    patch({ picked });
  });
  dialog.addEventListener('cancel', (ev) => { ev.preventDefault(); leave(); });

  return Object.freeze({ open, destroy: close });
}
