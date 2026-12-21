// R4-V2 P3-B3: the page bar (tab bar, right side), the phone top bar's buttons, and startShell(), the one call that makes the
// shell's buttons and keys work. The command bar and the keys sheet are imported on first use (the boot closure is at its budget).
import { NAV } from '../../core/routes.js';
import { createKeys, createSingleKeys } from '../../core/keys.js';
import { announce } from '../../core/a11y.js';
import { STRINGS as S } from '../../strings/en.js';
import { esc, fill, icon, bindCounts } from './rail.js';
import { systemPill } from './system-pill.js';

const glyph = (paths) => `<svg class="i" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;
const GLYPH = Object.freeze({
  search: glyph('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
  plus: glyph('<path d="M12 5v14M5 12h14"/>'),
  keyboard: glyph('<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>'),
  theme: glyph('<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>'),
});

/** Right side of the tab bar, in the order it is drawn: pill, search, New video, keys, theme, New screens (the way to the third look), Settings. `nv` parts hide below 64rem; `nv-wide` (the New screens text) shows only from 96rem. */
export function pageBarHtml() {
  const gear = NAV.find((n) => n.gear);
  return [
    systemPill(),
    `<button class="searchbtn" type="button" data-action="cmd" aria-keyshortcuts="Control+K" aria-label="${esc(S.shell.searchLabel)}">${GLYPH.search}<span class="lbl">${esc(S.shell.search)}</span><kbd>Ctrl K</kbd></button>`,
    `<button class="btn" type="button" data-action="newvideo" aria-keyshortcuts="N" aria-label="${esc(S.shell.newVideo)}">${GLYPH.plus}<span class="nv-lbl">${esc(S.shell.newVideo)}</span></button>`,
    `<button class="btn btn-icon nv" type="button" data-action="keys" aria-keyshortcuts="?" aria-label="${esc(S.shell.keysLabel)}">${GLYPH.keyboard}</button>`,
    `<button class="btn btn-icon nv" type="button" data-action="theme" aria-label="${esc(S.shell.themeLabel)}">${GLYPH.theme}</button>`,
    `<a class="btn btn-quiet nv nv-wide" href="/?ui=3">${esc(S.shell.newScreens)}</a>`, // a plain link: the server sets the look for this browser and opens "/"
    `<a class="btn btn-icon gear" href="${esc(gear.hash)}" data-nav="${esc(gear.key)}" aria-label="${esc(S.nav[gear.key])}">${icon(gear.icon)}</a>`,
  ].join('');
}

/** Search and New video for the phone top bar (appended after the brand and the pill). */
export function topbarActionsHtml() {
  return [
    `<button class="btn btn-icon" type="button" data-action="cmd" aria-label="${esc(S.shell.topSearch)}">${GLYPH.search}</button>`,
    `<button class="btn btn-icon" type="button" data-action="newvideo" aria-label="${esc(S.shell.newVideo)}">${GLYPH.plus}</button>`,
  ].join('');
}

const THEME_CYCLE = ['auto', 'dark', 'light'];

/** What a shell button or key can do. The two sheets load on first use; a failed load is said out loud. `singleKeys` is the on/off switch of the letter shortcuts. */
export function createShellActions({ doc = document, win = window, singleKeys = createSingleKeys({ root: doc.documentElement }) } = {}) {
  const lazy = (load, use) => async () => {
    try {
      use(await load());
    } catch (err) {
      console.error('A shell part did not load', err);
      announce('assertive', S.shell.loadFailed, doc);
    }
  };
  const actions = Object.freeze({
    search: lazy(() => import('../pp-command.js'), (m) => m.openCommand({ doc, actions })), // actions is read when the bar opens
    keys: lazy(() => import('../keys-sheet.js'), (m) => m.openKeysSheet({ doc, singleKeys })),
    // The New video sheet belongs to a later package: a page that has one cancels this event; until then Ideas is where a video starts.
    newVideo: () => { if (win.dispatchEvent(new win.CustomEvent('pp:new-video', { cancelable: true }))) win.location.hash = '#/ideas'; },
    theme: () => {
      const attr = doc.documentElement.getAttribute('data-theme');
      const now = THEME_CYCLE.includes(attr) ? attr : 'auto'; // no attribute = Auto
      const next = THEME_CYCLE[(THEME_CYCLE.indexOf(now) + 1) % THEME_CYCLE.length];
      win.dispatchEvent(new win.CustomEvent('app:theme', { detail: next })); // the shell's applyTheme listens
      announce('polite', fill(S.shell.themeSaid, { name: S.theme[next] }), doc);
    },
    toggleSingleKeys: () => { // runs after the command bar has closed, so the page's polite region is readable again
      singleKeys.set(!singleKeys.isOn());
      announce('polite', singleKeys.isOn() ? S.keys.singleKeysOnSaid : S.keys.singleKeysOffSaid, doc);
    },
    singleKeys,
    go: (hash) => { win.location.hash = hash; },
  });
  return actions;
}

const BUTTON_ACTION = Object.freeze({ cmd: 'search', keys: 'keys', newvideo: 'newVideo', theme: 'theme' });

/** Makes [data-action] buttons and the global keys work, and listens for badge counts. Returns { actions, destroy }. */
export function startShell({ doc = document, win = window } = {}) {
  const actions = createShellActions({ doc, win });
  const onClick = (e) => {
    const button = e.target?.closest?.('[data-action]') ?? null;
    const name = button ? BUTTON_ACTION[button.dataset.action] : null;
    if (name) actions[name]();
  };
  doc.addEventListener('click', onClick);
  const keys = createKeys({ doc, actions, singleKeys: actions.singleKeys });
  const unbindCounts = bindCounts(win, doc);
  return {
    actions,
    destroy: () => { doc.removeEventListener('click', onClick); keys.destroy(); unbindCounts(); },
  };
}
