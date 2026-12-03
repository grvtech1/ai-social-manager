// New video chooser dialog (R4-V2 P3-B4).
// Opens when the user clicks "+ New video" (data-action="newvideo"), presses N, or the command palette triggers it.
// Five choices:
//   1. From a topic or link  → #/ideas
//   2. AI voice video        → video picker sub-step → #/videos/<id>/tools?tab=fullai
//   3. 3D reel from a reel folder → #/make/3d
//   4. Riso episode (Series) → #/series  (disabled + settings link when risoReels is off)
//   5. Record yourself       → #/videos
//
// Pure: no globalThis at import. createDialog from pp-dialog handles focus trap, Esc and focus return.
import { createDialog } from './pp-dialog.js';
import { STRINGS as S } from '../strings/en.js';

const C = S.chooser;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function buildBody(doc, { getRisoEnabled, onPick }) {
  const risoOn = getRisoEnabled();

  // Each row: { target, label, hint, hash, disabled, risoOff }
  const rows = [
    { target: 'ideas',       label: C.ideas.label,   hint: C.ideas.hint,   hash: '#/ideas' },
    { target: 'fullai-picker', label: C.fullai.label, hint: C.fullai.hint, hash: null },  // sub-step, handled below
    { target: 'make-3d',     label: C.make3d.label,  hint: C.make3d.hint,  hash: '#/make/3d' },
    { target: 'series',      label: C.series.label,  hint: C.series.hint,  hash: '#/series', risoOff: !risoOn },
    { target: 'record',      label: C.record.label,  hint: C.record.hint,  hash: '#/videos' },
  ];

  const list = doc.createElement('ul');
  list.className = 'chooser-list';

  for (const row of rows) {
    const li = doc.createElement('li');

    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-chooser-target', row.target);
    if (row.risoOff) {
      btn.setAttribute('aria-disabled', 'true');
      btn.setAttribute('data-riso-off', '');
      btn.disabled = false; // keep in tab order so the user can read the note
    }

    const labelEl = doc.createElement('span');
    labelEl.className = 'chooser-label';
    labelEl.textContent = row.label;

    const hintEl = doc.createElement('span');
    hintEl.className = 'chooser-hint';
    if (row.risoOff) {
      hintEl.textContent = `${C.seriesOff} ${C.seriesOffLink}`;
    } else {
      hintEl.textContent = row.hint;
    }

    btn.append(labelEl, hintEl);
    li.append(btn);
    list.append(li);

    btn.addEventListener('click', () => {
      if (row.risoOff) return; // disabled state: do nothing
      onPick(row.target, row.hash);
    });
  }

  return list;
}

/**
 * Opens the new-video chooser dialog.
 * @param {object} opts
 * @param {Document} [opts.doc]
 * @param {() => boolean} [opts.getRisoEnabled]
 * @param {() => Promise<Array>} [opts.getVideos]
 * @param {(hash: string) => void} [opts.onNavigate]  called when the user picks an option that goes straight to a hash
 */
export function openNewVideoChooser({ doc = globalThis.document, getRisoEnabled = () => false, getVideos = async () => [], onNavigate = null } = {}) {
  let handle = null;

  function navigate(hash) {
    handle?.close();
    if (onNavigate) {
      onNavigate(hash);
    } else {
      doc.defaultView.location.hash = hash;
    }
  }

  const body = buildBody(doc, {
    getRisoEnabled,
    onPick: (target, hash) => {
      if (hash) {
        navigate(hash);
      }
      // fullai-picker: future sub-step — for now go to videos
      if (target === 'fullai-picker') {
        navigate('#/videos');
      }
    },
  });

  handle = createDialog({
    title: C.title,
    content: body,
    closeLabel: C.close,
    sheet: true,
    doc,
  }).open();

  return handle;
}

/**
 * Listens on `win` for the cancelable `pp:new-video` custom event that the "+ New video" button emits.
 * When it fires, cancels the event (so the button's fallback to #/ideas does not run) and calls openChooser.
 * Returns { stop } to remove the listener.
 */
export function startChooserListener({ win = globalThis, doc = globalThis.document, getRisoEnabled = () => false, getVideos = async () => [], openChooser = null } = {}) {
  const onNewVideo = (ev) => {
    ev.preventDefault();
    if (openChooser) {
      openChooser();
    } else {
      openNewVideoChooser({ doc, getRisoEnabled, getVideos });
    }
  };
  win.addEventListener('pp:new-video', onNewVideo);
  // Return the stop function directly (not an object) so callers can do: const stop = startChooserListener(...); stop();
  return () => win.removeEventListener('pp:new-video', onNewVideo);
}
