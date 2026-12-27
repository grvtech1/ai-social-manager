// R4-V2 P3-B3: the command bar (plan 3.3 <pp-command>), opened by Ctrl+K, "/" and the search buttons. Loaded on first use.
// A native <dialog> opened with showModal(): the browser traps Tab, makes the page behind it inert and closes on Esc.
// The input is a combobox over a listbox of labelled groups (aria-activedescendant). The result count is said 400 ms after typing stops,
// through a status line INSIDE the sheet: the page's own polite region is inert while a modal is open, so nothing there would be spoken.
// commandItems / filterItems / resultsText are pure. modalDialog() is shared with the keys sheet.
import { NAV } from '../core/routes.js';
import { restoreFocus } from '../core/a11y.js';
import { STRINGS as S } from '../strings/en.js';
import { esc, fill, createSayer } from './shell/rail.js';
import { INDEX as SETTINGS_INDEX } from '../features/settings/settings-index.js';

const C = S.command;
const SETTINGS_SECTIONS = ['accounts', 'brand', 'voice', 'ai', 'rules', 'system'];
const ANNOUNCE_AFTER_MS = 400;
const MAX_VIDEOS = 5;
const frozen = (o) => Object.freeze(o);

/** Everything the bar can do or open without typing: Do (extra verbs first, then New video), Go to (every page), Settings, and (when the index is known) each setting field. */
export function commandItems({ extraDo = [], singleKeysOn = true, settingsIndex = null } = {}) {
  const fieldItems = settingsIndex
    ? Object.entries(settingsIndex).map(([path, entry]) => frozen({ id: `field-${path}`, group: 'field', label: `${entry.label} · ${C.settingsNames[entry.section] ?? entry.section}`, hash: `#/settings/${entry.section}?tab=${entry.tab}&field=${path}` }))
    : [];
  return frozen([
    ...extraDo.map((o) => frozen({ ...o, group: 'do' })),
    frozen({ id: 'do-new-video', group: 'do', label: S.shell.newVideo, action: 'newVideo' }),
    frozen({ id: 'do-single-keys', group: 'do', label: singleKeysOn ? C.singleKeysOff : C.singleKeysOn, action: 'toggleSingleKeys' }),
    // The way back to the third look on every width: the bar's own "New screens" button shows only on a very wide window.
    frozen({ id: 'do-new-screens', group: 'do', label: S.shell.newScreens, run: () => globalThis.window.location.assign('/?ui=3') }),
    ...NAV.map((n) => frozen({ id: `go-${n.key}`, group: 'go', label: S.nav[n.key], hash: n.hash })),
    ...SETTINGS_SECTIONS.map((s) => frozen({ id: `settings-${s}`, group: 'settings', label: C.settingsNames[s], hash: `#/settings/${s}` })),
    ...fieldItems,
  ]);
}

/** Items whose label contains the query (case does not matter); an empty query keeps all. Always a new array. */
export function filterItems(items, query) {
  const q = String(query ?? '').trim().toLowerCase();
  return q ? items.filter((i) => i.label.toLowerCase().includes(q)) : [...items];
}

/** A command that goes to another page hands focus to the router; anything else closes the bar and gives focus back to the opener. */
export const shouldLeave = (entry, currentHash) => Boolean(entry?.hash) && entry.hash !== currentHash;

export const resultsText = (n) => (n === 0 ? C.results.none : fill(n === 1 ? C.results.one : C.results.other, { n }));

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/**
 * Where Tab or Shift+Tab must send focus to stay inside a sheet, or null when the browser may move on its own. Native showModal()
 * lets Tab leave to the browser's own toolbar after the last control (focus then sits on <body>), so the ends are wrapped by hand
 * (same rule as pp-dialog). `active` outside `items` counts as "left the sheet".
 */
export function tabWrapTarget(items, active, shift) {
  if (items.length === 0) return null;
  const at = items.indexOf(active);
  if (shift && at <= 0) return items.at(-1);
  if (!shift && (at === -1 || at === items.length - 1)) return items[0];
  return null;
}

/**
 * A modal sheet. Esc and the backdrop close it; any [data-close] inside closes it. On close the node is removed and focus goes
 * back to the opener (or the page heading when it is gone) unless leave() was used because the sheet sent the user to another page.
 */
export function modalDialog(doc, { className, labelledBy, html, onClose = null }) {
  const opener = doc.activeElement;
  const dialog = doc.createElement('dialog');
  dialog.className = `pp-sheet ${className}`;
  dialog.setAttribute('aria-labelledby', labelledBy);
  dialog.innerHTML = html;
  doc.body.append(dialog);
  let restore = true;
  dialog.addEventListener('close', () => {
    dialog.remove();
    onClose?.();
    if (restore) restoreFocus(opener, doc.getElementById('view'));
  });
  dialog.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const items = [...dialog.querySelectorAll(FOCUSABLE)].filter((el) => el.tabIndex >= 0 && el.getClientRects().length > 0);
    const target = tabWrapTarget(items, doc.activeElement, e.shiftKey);
    if (!target) return;
    e.preventDefault();
    target.focus({ preventScroll: true });
  });
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog || e.target?.closest?.('[data-close]')) dialog.close();
  });
  dialog.showModal();
  return { dialog, close: () => dialog.close(), leave: () => { restore = false; dialog.close(); } };
}

/** "Open video" results for a typed query: title match, at most five; the id goes into the link URL-encoded. Nothing until something is typed. */
export function videoItems(videos, query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return [];
  return videos.filter((v) => (v.title ?? '').toLowerCase().includes(q)).slice(0, MAX_VIDEOS)
    .map((v) => frozen({ id: `video-${v.id}`, group: 'videos', label: v.title || C.untitled, hash: `#/videos/${encodeURIComponent(v.id)}` }));
}

const optionId = (i) => `pp-cmd-o-${i}`;

/** The list: one labelled group per heading (do, go, videos, settings), the options inside it, the active one marked. */
export function listHtml(entries, active) {
  if (!entries.length) return `<div class="pp-cmd-empty">${esc(C.results.none)}</div>`;
  const groups = entries.reduce((acc, it, i) => (acc.at(-1)?.name === it.group
    ? [...acc.slice(0, -1), { ...acc.at(-1), rows: [...acc.at(-1).rows, [it, i]] }]
    : [...acc, { name: it.group, rows: [[it, i]] }]), []);
  return groups.map((g) => {
    const options = g.rows.map(([it, i]) => `<div class="pp-cmd-opt" role="option" id="${optionId(i)}" data-i="${i}" aria-selected="${i === active}">${esc(it.label)}</div>`);
    return `<div role="group" aria-labelledby="pp-cmd-g-${g.name}"><div class="pp-cmd-group" id="pp-cmd-g-${g.name}">${esc(C.groups[g.name])}</div>${options.join('')}</div>`;
  }).join('');
}

async function defaultFetchVideos() {
  const { api } = await import('../core/dom.js');
  return (await api('GET', '/api/content')).map((v) => ({ id: v.id, title: v.title }));
}

const shell = () => `<div class="pp-sheet-box"><h2 id="pp-cmd-title" class="u-sr-only">${esc(C.title)}</h2>
<div class="pp-cmd-bar"><input class="pp-cmd-input" type="text" role="combobox" aria-expanded="true" aria-controls="pp-cmd-list" aria-autocomplete="list" aria-label="${esc(C.inputLabel)}" aria-describedby="pp-cmd-hint" autocomplete="off" spellcheck="false" placeholder="${esc(C.placeholder)}"><button class="btn btn-quiet" type="button" data-close>${esc(C.close)}</button></div>
<div class="pp-cmd-list" id="pp-cmd-list" role="listbox" aria-label="${esc(C.list)}"></div>
<p class="pp-cmd-note" data-note></p><p class="pp-cmd-hint" id="pp-cmd-hint">${esc(C.hint)}</p>
<p class="u-sr-only" role="status" data-status></p></div>`;

/**
 * Opens the bar. `actions` is the shell's action set (a Do item with an `action` name calls it; `actions.singleKeys` says which
 * way the single-keys item reads); `extraDo` adds verbs that are true right now (the pages that know them pass them); `fetchVideos`
 * returns [{ id, title }] for "Open video" (default: GET /api/content, once).
 */
export function openCommand({ doc = document, actions = {}, extraDo = [], fetchVideos = defaultFetchVideos } = {}) {
  const existing = doc.querySelector('dialog.pp-cmd[open]');
  if (existing) return existing;
  const items = commandItems({ extraDo, singleKeysOn: actions.singleKeys?.isOn() ?? true, settingsIndex: SETTINGS_INDEX });
  let state = { query: '', active: 0, videos: [] };
  let timer = null;
  let sayer = null;
  const sheet = modalDialog(doc, { className: 'pp-cmd', labelledBy: 'pp-cmd-title', html: shell(), onClose: () => { clearTimeout(timer); sayer?.cancel(); } });
  const { dialog } = sheet;
  const input = dialog.querySelector('.pp-cmd-input');
  const list = dialog.querySelector('.pp-cmd-list');
  sayer = createSayer(dialog.querySelector('[data-status]'));

  // Do, Go to, then videos, then Settings (plan 2.6), then single setting fields; videos and fields only once something is typed.
  const entries = () => {
    const found = filterItems(items, state.query);
    const typed = String(state.query ?? '').trim() !== '';
    const later = (i) => i.group === 'settings' || i.group === 'field';
    return [...found.filter((i) => !later(i)), ...videoItems(state.videos, state.query), ...found.filter((i) => i.group === 'settings'), ...(typed ? found.filter((i) => i.group === 'field') : [])];
  };
  const clamp = (all) => Math.min(state.active, Math.max(all.length - 1, 0));

  // The active option and the input's aria-activedescendant: only attributes change when an arrow key is pressed.
  const markActive = (all) => {
    const active = clamp(all);
    for (const opt of list.querySelectorAll('[role="option"]')) opt.setAttribute('aria-selected', String(Number(opt.dataset.i) === active));
    input.setAttribute('aria-expanded', String(all.length > 0));
    if (all.length) input.setAttribute('aria-activedescendant', optionId(active));
    else input.removeAttribute('aria-activedescendant');
    list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  };
  // The whole list is drawn again only when the entries change (typing, the videos arriving).
  const paint = () => {
    const all = entries();
    list.innerHTML = listHtml(all, clamp(all));
    markActive(all);
    return all;
  };

  const choose = (entry) => {
    if (!entry) return;
    const here = doc.defaultView.location.hash;
    if (shouldLeave(entry, here)) sheet.leave(); else sheet.close();
    if (entry.run) entry.run();
    else if (entry.action) actions[entry.action]?.();
    else if (entry.hash && entry.hash !== here) doc.defaultView.location.hash = entry.hash;
  };

  input.addEventListener('input', () => {
    state = { ...state, query: input.value, active: 0 };
    const all = paint();
    clearTimeout(timer);
    timer = setTimeout(() => sayer.say(resultsText(all.length)), ANNOUNCE_AFTER_MS);
  });
  input.addEventListener('keydown', (e) => {
    const all = entries();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      state = { ...state, active: all.length ? (state.active + step + all.length) % all.length : 0 };
      markActive(all);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(all[clamp(all)]);
    }
  });
  list.addEventListener('click', (e) => {
    const opt = e.target?.closest?.('[data-i]') ?? null;
    if (opt) choose(entries()[Number(opt.dataset.i)]);
  });

  paint();
  fetchVideos().then((videos) => { state = { ...state, videos }; paint(); }).catch((err) => {
    console.error('The command bar could not list videos', err);
    if (!dialog.isConnected) return; // closed before the answer came
    dialog.querySelector('[data-note]').textContent = C.videosFailed;
    sayer.say(C.videosFailed);
  });
  return dialog;
}
