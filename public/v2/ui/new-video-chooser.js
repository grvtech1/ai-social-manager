// New video chooser dialog (R4-V2 P3-B4).
// Opens when the user clicks "+ New video" (data-action="newvideo"), presses N, or the command palette triggers it.
// Five choices:
//   1. From a topic or link  → #/ideas
//   2. AI voice video        → video picker sub-step → #/videos/<id>/tools?tab=fullai
//   3. 3D reel from a reel folder → #/make/3d
//   4. Riso episode (Series) → #/series  (riso off → navigates to #/settings/system?tab=advanced)
//   5. Record yourself       → video picker sub-step → #/record/<id>
//
// Pure: no globalThis at import. createDialog from pp-dialog handles focus trap, Esc and focus return.
import { createDialog } from './pp-dialog.js';
import { STRINGS as S } from '../strings/en.js';

const C = S.chooser;

function buildMainList(doc, { getRisoEnabled, onPick }) {
  const risoOn = getRisoEnabled();

  // Each row: { target, label, hint, hash, risoOff }
  const rows = [
    { target: 'ideas',         label: C.ideas.label,   hint: C.ideas.hint,   hash: '#/ideas' },
    { target: 'fullai-picker', label: C.fullai.label,  hint: C.fullai.hint,  hash: null },
    { target: 'make-3d',       label: C.make3d.label,  hint: C.make3d.hint,  hash: '#/make/3d' },
    { target: 'series',        label: C.series.label,  hint: C.series.hint,  hash: risoOn ? '#/series' : '#/settings/system?tab=advanced', risoOff: !risoOn },
    { target: 'record',        label: C.record.label,  hint: C.record.hint,  hash: null },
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
    }

    const labelEl = doc.createElement('span');
    labelEl.className = 'chooser-label';
    labelEl.textContent = row.label;

    const hintEl = doc.createElement('span');
    hintEl.className = 'chooser-hint';
    hintEl.textContent = row.risoOff ? `${C.seriesOff} ${C.seriesOffLink}` : row.hint;

    btn.append(labelEl, hintEl);
    li.append(btn);
    list.append(li);

    btn.addEventListener('click', () => onPick(row.target, row.hash));
  }

  return list;
}

function buildSubStep(doc, { target, getVideos, onNavigate, onBack }) {
  const isRecord = target === 'record';
  const makeLink = (id) => (isRecord ? `#/record/${encodeURIComponent(id)}` : `#/videos/${encodeURIComponent(id)}/tools?tab=fullai`);

  const wrap = doc.createElement('div');
  wrap.className = 'chooser-substep';

  // Header: Back button + hint title
  const hdr = doc.createElement('div');
  hdr.className = 'chooser-substep-header';

  const backBtn = doc.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'chooser-back';
  backBtn.setAttribute('data-back', '');
  backBtn.textContent = C.subStepBack;
  // A load that answers after Back or after the dialog closed must not touch the (now detached) step.
  let cancelled = false;
  const gone = () => cancelled || wrap.isConnected === false;
  backBtn.addEventListener('click', () => { cancelled = true; onBack(); });

  const hintEl = doc.createElement('p');
  hintEl.className = 'chooser-substep-hint';
  hintEl.textContent = isRecord ? C.pickVideoHintRecord : C.pickVideoHint;

  hdr.append(backBtn, hintEl);

  // Body: loading state initially
  const body = doc.createElement('div');
  body.className = 'chooser-substep-body';
  body.setAttribute('aria-live', 'polite');
  body.setAttribute('aria-atomic', 'false');

  wrap.append(hdr, body);

  const status = (text, cls = 'chooser-status') => {
    const p = doc.createElement('p');
    p.className = cls;
    p.textContent = text;
    return p;
  };
  const actionButton = (label, attr, onClick) => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'chooser-action';
    b.setAttribute(attr, '');
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  };
  const showVideos = (videos) => {
    const recent = (videos || []).slice(0, 8);
    if (recent.length === 0) {
      body.replaceChildren(status(C.noVideos), actionButton(C.noVideosAction, 'data-go-ideas', () => onNavigate('#/ideas')));
      return;
    }
    const ul = doc.createElement('ul');
    ul.className = 'chooser-video-list';
    for (const v of recent) {
      const li = doc.createElement('li');
      const a = doc.createElement('a');
      a.setAttribute('href', makeLink(v.id));
      a.className = 'chooser-video-link';
      a.textContent = v.title || v.id;
      a.addEventListener('click', (ev) => {
        ev.preventDefault();
        onNavigate(makeLink(v.id));
      });
      li.append(a);
      ul.append(li);
    }
    body.replaceChildren(ul);
  };
  const load = () => {
    body.replaceChildren(status(C.videoLoading));
    Promise.resolve()
      .then(() => getVideos())
      .then((videos) => { if (!gone()) showVideos(videos); })
      .catch(() => {
        if (gone()) return;
        body.replaceChildren(status(C.videoFailed, 'chooser-status chooser-status--error'), actionButton(C.videoRetry, 'data-retry', load));
      });
  };
  load();

  return wrap;
}

function buildBody(doc, { getRisoEnabled, getVideos, onNavigate }) {
  const container = doc.createElement('div');
  container.className = 'chooser-container';
  let lastTarget = null;

  function showMainList(returning) {
    const list = buildMainList(doc, {
      getRisoEnabled,
      onPick: (target, hash) => {
        if (target === 'fullai-picker' || target === 'record') {
          lastTarget = target;
          showSubStep(target);
          return;
        }
        if (hash) onNavigate(hash);
      },
    });
    container.replaceChildren(list);
    if (returning && lastTarget) {
      container.querySelector(`[data-chooser-target="${lastTarget}"]`)?.focus();
    }
  }

  function showSubStep(target) {
    const panel = buildSubStep(doc, {
      target,
      getVideos,
      onNavigate,
      onBack: () => showMainList(true),
    });
    container.replaceChildren(panel);
    panel.querySelector('[data-back]')?.focus();
  }

  showMainList(false);
  return container;
}

/**
 * Opens the new-video chooser dialog.
 * @param {object} opts
 * @param {Document} [opts.doc]
 * @param {() => boolean} [opts.getRisoEnabled]
 * @param {() => Promise<Array>} [opts.getVideos]
 * @param {(hash: string) => void} [opts.onNavigate]  called when the user picks an option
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

  const body = buildBody(doc, { getRisoEnabled, getVideos, onNavigate: navigate });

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
 * Returns a stop function to remove the listener.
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
  return () => win.removeEventListener('pp:new-video', onNewVideo);
}
