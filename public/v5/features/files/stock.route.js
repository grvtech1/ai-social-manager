// UI3 "Your files": the wiring of the free clip <dialog>. Browser only. A search is sent to Pexels by the app on the laptop;
// one press downloads one clip into his files, on no line of any video.
import { STOCK as S } from '../../strings/en.files-more.js';
import { fmt } from '../../strings/en.js';
import { createRedraw } from '../../core/redraw.js';
import { creditOf, stockBodyView, stockHeadView } from './stock.view.js';

const why = (err) => [err?.message, err?.hint].filter(Boolean).join(' ');
const fresh = () => ({ phase: 'ask', clips: [], why: '', busy: '', done: new Set(), notes: new Map() });

/**
 * deps = { dialog (STOCK_DIALOG in the page), calls, closed({ added }), doc }. Returns { open({ contentId, title }), destroy() }.
 */
export function createStockSheet({ dialog, calls, closed, doc = document }) {
  const $ = (id) => dialog.querySelector(`#${id}`);
  const body = createRedraw($('fl-stockbody'), doc);
  const input = $('fl-stockq');
  let target = { contentId: '', title: '' };
  let state = fresh();
  let added = [];
  let turn = 0;
  let opening = 0; // grows when the box opens and when it closes
  let gone = false;

  const say = (text) => { $('fl-stocksay').textContent = text; };
  const patch = (change) => { state = { ...state, ...change }; body(String(stockBodyView(state))); };

  async function search() {
    const q = input.value.trim();
    if (q.length < 2 || state.phase === 'searching') { input.focus(); return; }
    turn += 1;
    const mine = turn;
    patch({ ...fresh(), phase: 'searching', done: state.done });
    say(S.searching);
    try {
      const clips = await calls.stockSearch(q);
      if (mine !== turn) return;
      patch({ phase: 'found', clips });
      say(clips.length === 1 ? S.foundOne : clips.length ? fmt(S.found, { n: clips.length }) : S.none);
    } catch (err) {
      if (mine !== turn) return;
      const noKey = err?.code === 'missing_requirement';
      patch({ phase: noKey ? 'noKey' : 'failed', why: why(err) });
      say(noKey ? S.noKey : fmt(S.failed, { why: why(err) }));
    }
  }

  async function put(id) {
    if (state.busy || state.done.has(id)) return;
    const clip = state.clips.find((c) => c.id === id);
    const mine = turn;
    const at = opening;
    const { contentId } = target;
    const notes = new Map(state.notes);
    notes.delete(id);
    patch({ busy: id, notes });
    try {
      const row = await calls.stockAdd(id, contentId);
      if (gone) return;
      if (at !== opening) { closed({ added: [row.id], contentId }); return; } // the box was closed while the clip came
      added = [...added, row.id];
      if (mine !== turn) return;
      if (!row.forVideo) {
        patch({ busy: '', notes: new Map(state.notes).set(id, S.notFor) });
        return;
      }
      patch({ busy: '', done: new Set(state.done).add(id) });
      say(fmt(S.said, { credit: row.credit || creditOf(clip?.author) }));
      dialog.querySelector(`[data-focus="put:${id}"]`)?.focus();
    } catch (err) {
      if (mine !== turn) return;
      patch({ busy: '', notes: new Map(state.notes).set(id, fmt(S.putFailed, { why: why(err) })) });
      say(fmt(S.putFailed, { why: why(err) }));
    }
  }

  function close() {
    turn += 1;
    opening += 1;
    if (dialog.open) dialog.close();
  }
  function leave() {
    const got = added;
    close();
    closed({ added: got, contentId: target.contentId });
  }

  function open({ contentId = '', title = '' } = {}) {
    turn += 1;
    opening += 1;
    target = { contentId, title };
    added = [];
    state = fresh();
    input.value = '';
    $('fl-stockhead').innerHTML = String(stockHeadView(title));
    say('');
    patch({});
    dialog.showModal();
    input.focus();
  }

  dialog.querySelector('form').addEventListener('submit', (ev) => { ev.preventDefault(); search(); });
  dialog.addEventListener('click', (ev) => {
    if (ev.target === dialog || ev.target.closest('[data-stock="close"]')) { leave(); return; }
    // The way to the key leaves this page: the box must not stay over the next one.
    if (ev.target.closest('a[href^="#/"]')) { close(); return; }
    const press = ev.target.closest('[data-put]');
    if (press && press.getAttribute('aria-disabled') !== 'true') put(press.dataset.put);
  });
  dialog.addEventListener('cancel', (ev) => { ev.preventDefault(); leave(); });

  return Object.freeze({ open, destroy() { gone = true; close(); } });
}
