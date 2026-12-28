// A change he left in Edit, on Check: "Make it again" does what "Next: Check" in Edit does (one new version from his draft, then its finished video).
// The page then loads again and shows the making. blocked() = why nothing may start now ('' = it may); onBusy(on) holds the other boxes meanwhile.
import { lostReply } from '../../core/write-guard.js';
import { EDIT_WAITS as W } from '../../strings/en.edit-waits.js';
import { REMAKE } from '../../strings/en.remake.js';
import { makeFromEdit, readSettings } from './remake.api.js';
import { warnings } from './remake.model.js';
import { loadReview } from './review.api.js';
import { waitsView } from './waits.view.js';

/** Another video, another draft or no waiting change: what he pressed for is not what is there now. */
const moved = (a, b) => a.version?.id !== b?.version?.id || a.editWaits?.rev !== b?.editWaits?.rev;
const whyNot = (err, sound) => (lostReply(err) ? W.noAnswer : err?.status === 409 && /in progress/i.test(err.message) ? W.working : sound ? W.failedSound : W.failed);

export function mountWaits(slot, { detail, approved, api, reload, blocked = () => '', onBusy = () => {} }) {
  if (!slot) return null;
  const { id } = detail.item;
  const sound = Boolean(detail.editWaits?.sound);
  const doc = slot.ownerDocument;
  const stop = new AbortController();
  let alive = true;
  let held = false; // his OK or another request is on its way
  let ui = Object.freeze({ asks: null, busy: false, error: '' });

  function show(patch, focus) {
    if (!alive) return;
    ui = Object.freeze({ ...ui, ...patch });
    const had = slot.contains(doc.activeElement);
    slot.innerHTML = String(waitsView({ id, sound, approved, ...ui }));
    if (focus || had) slot.querySelector(focus ?? '#rw-h')?.focus();
  }

  async function start(confirmed) {
    if (ui.busy || held) return;
    const why = blocked();
    if (why) { show({ error: why }, '[data-waits="go"]'); return; }
    show({ busy: true, asks: null, error: '' }, '[data-waits="go"]');
    onBusy(true);
    try {
      const { paid, auto } = confirmed ? {} : warnings(detail, await readSettings(api), 'render');
      const asks = [paid && REMAKE.paid, auto && REMAKE[auto]].filter(Boolean);
      if (asks.length) { show({ busy: false, asks }, '[data-waits="no"]'); return; } // never the yes: a second Enter must not start it
      if (!alive) return;
      await makeFromEdit(api, id, detail.editWaits.rev);
      await reload();
    } catch (err) {
      const next = await loadReview(api, id).catch(() => null);
      if (!alive) return;
      if (next && moved(detail, next)) await reload(next);
      else show({ busy: false, error: whyNot(err, sound) }, '[data-waits="go"]');
    } finally {
      onBusy(false);
    }
  }

  const DO = Object.freeze({ go: () => start(false), yes: () => start(true), no: () => show({ asks: null }, '[data-waits="go"]') });
  slot.addEventListener('click', (ev) => DO[ev.target.closest('[data-waits]')?.dataset.waits]?.(), { signal: stop.signal });
  slot.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || !ui.asks) return;
    ev.preventDefault();
    DO.no();
  }, { signal: stop.signal });

  show({});
  return Object.freeze({
    start: DO.go,
    blocked: () => (ui.busy ? REMAKE.blocked : ''),
    onBusy: (on) => { held = on; },
    cleanup: () => { alive = false; stop.abort(); },
  });
}
