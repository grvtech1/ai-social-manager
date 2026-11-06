// R4-V2 P7-S1: the pieces the three sections (Accounts, System, AI) share: a card, a status chip, one delegated click listener, the tabs that load a
// panel when it is first shown, and the helpers for a phone. The route (settings.route.js, P7-S2) draws the page header, the section menu and the
// save bar; a section draws only its body. Own class names are pp-set-*. Uses the v2 primitives only; every word is settingsA in strings/en.js.
import { html } from '../../core/dom.js';
import { announce } from '../../core/a11y.js';
import { icon, attr } from '../../ui/button.js';
import { loading, error as errorBox } from '../../ui/state.js';
import { createTabs } from '../../ui/pp-tabs.js';
import { toast } from '../../ui/pp-toast-region.js';
import { STRINGS } from '../../strings/en.js';
import { plainServerText, plainInfo } from './settings-a.plain.js';

const T = STRINGS.settingsA;
const GLYPH = Object.freeze({ ok: 'check', warn: 'alert', bad: 'x', off: 'pause' });

/** A card with a heading. `body`, `head` and `sub` (text or markup) are drawn as given. */
export function card({ id, title, sub, body, head }) {
  return html`<section class="pp-set-card" aria-labelledby="${id}-h"><div class="pp-set-card__head"><h2 class="pp-set-card__title" id="${id}-h">${title}</h2>${head ?? ''}</div>${sub ? html`<p class="pp-set-card__sub">${sub}</p>` : ''}${body ?? ''}</section>`;
}

/**
 * A group that a phone can fold: a <details> with a 44 px summary (the title and, when there is one, the state in words), drawn like a card.
 * `open` is decided when the page is drawn (isWide()): open on a wide screen, closed on a phone, so a long page stays short. The fields inside
 * stay on the page whether it is open or not. A wrong value inside opens it (settings-a.form.js).
 */
export function fold({ id, title, state, sub, body, open = true }) {
  return html`<details class="pp-set-fold" id="${id}"${attr('open', open ? true : null)}><summary class="pp-set-fold__sum"><span class="pp-set-fold__title">${title}</span>${state ? html`<span class="pp-set-fold__state">${state}</span>` : ''}</summary><div class="pp-set-fold__body">${sub ? html`<p class="pp-set-card__sub">${sub}</p>` : ''}${body ?? ''}</div></details>`;
}

/** True on a screen at least 48rem wide (the phone breakpoint of the look). Groups are open there and folded on a phone. */
export const isWide = () => globalThis.matchMedia?.('(min-width: 48rem)')?.matches ?? true;

/** The raw text of a server message behind a CLOSED "Technical details" (escaped by the template; links and paths were replaced before). */
export function technicalHtml(text) {
  return text ? html`<details class="pp-set-details pp-set-tech"><summary>${T.plain.technical}</summary><p class="pp-set-meta">${text}</p></details>` : '';
}

/** One server message as plain words plus its Technical details. kind: 'error' (a failure) or 'info' (a description or a log line). Nothing gives ''. */
export function explained(raw, kind = 'error') {
  const r = kind === 'error' ? plainServerText(raw) : plainInfo(raw);
  return r ? html`<span>${r.plain}</span>${technicalHtml(r.technical)}` : '';
}

/**
 * A tab strip that hides tabs (a phone is narrow): after the page is on screen the open tab is scrolled into view, centred, without taking focus.
 * `later` runs it after the page is attached (the router attaches a page after render() returns).
 */
export function scrollSelectedTab(host, { later = (fn) => globalThis.setTimeout(fn, 0) } = {}) {
  later(() => host.querySelector('.pp-tabs__tab[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' }));
}

/** An icon and a word, always both: colour is never the only signal. tone: ok | warn | bad | off */
export const chip = ({ tone, word }) => html`<span class="pp-set-chip" data-tone="${tone}">${icon(GLYPH[tone] ?? 'pause')}${word}</span>`;

/** A short confirmation. The toast speaks its own sentence through the polite region (pp-toast-region), so nothing is announced twice. Never for errors. */
export function done(text) {
  toast(text);
}

let problemSeq = 0;

/**
 * An error is SAID (the assertive region, which a sighted person cannot see) AND DRAWN where it happened: a sentence inside the card or row of
 * `anchor` (the button or field the person used), linked to the field in that place by aria-describedby. One sentence at a time in a place; the next
 * action or a redraw of the panel removes it. `invalid`: the field holds a wrong value (aria-invalid), not a failed action. Returns the sentence element.
 */
export function problem(text, anchor = null, { say = announce, invalid = false } = {}) {
  if (!text) return null;
  say('assertive', text);
  const host = anchor?.closest?.('[data-problem-host], .pp-set-card') ?? anchor?.parentElement ?? null;
  if (!host) return null;
  const field = anchor.matches?.('input, select, textarea') ? anchor : host.querySelector('input, select, textarea');
  const old = [...host.querySelectorAll('.pp-set-problem')];
  const oldIds = new Set(old.map((n) => n.id));
  old.forEach((n) => n.remove());
  const p = host.ownerDocument.createElement('p');
  p.className = 'err pp-set-problem';
  p.id = `pp-problem-${++problemSeq}`;
  p.textContent = text;
  host.append(p);
  if (field) {
    const ids = (field.getAttribute('aria-describedby') ?? '').split(' ').filter((id) => id && !oldIds.has(id));
    field.setAttribute('aria-describedby', [...ids, p.id].join(' '));
    if (invalid) field.setAttribute('aria-invalid', 'true');
  }
  return p;
}

/** An id that is unique for a row: uid('key-save', 'groq_api_key') -> key-save-groq_api_key. A button with an id gets its own reason id (why), never a shared one. */
export const uid = (prefix, key) => `${prefix}-${String(key).replace(/[^A-Za-z0-9_-]/g, '-')}`;

/** Writes the state words into the summary of the fold with this id, inside root. */
export function setFoldState(root, foldId, text) {
  const el = root.querySelector(`#${foldId} .pp-set-fold__state`);
  if (el) el.textContent = text;
}

/** After a panel is drawn again the button that had focus is gone: focus the first of `selectors` found in `root`, else `root` itself. */
export function focusAfter(root, ...selectors) {
  const target = selectors.map((s) => root.querySelector(s)).find(Boolean) ?? root;
  if (target === root && !root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1');
  target.focus({ preventScroll: true });
  return target;
}

/** The words for an error thrown by a call: the server's own sentence when it has one. */
export const errorText = (err, fallback = T.common.failed) => (err?.name === 'AbortError' ? '' : String(err?.message || fallback));

/**
 * One click listener for the section: `actions` = { name: (el, ev) => Promise|void } looked up by [data-action]. A second click on the same
 * button while it runs is ignored (aria-busy); a failing action goes to `onError(err, el)`. A real link (an <a href>) is left to the browser.
 */
export function bindActions(root, actions, onError) {
  const onClick = async (ev) => {
    const el = ev.target?.closest?.('[data-action]');
    const run = actions[el?.getAttribute('data-action')];
    if (!el || !run) return;
    if (el.tagName === 'A' && el.getAttribute('href')) return;
    ev.preventDefault();
    if (el.getAttribute('aria-busy') === 'true' || el.getAttribute('aria-disabled') === 'true') return;
    el.setAttribute('aria-busy', 'true');
    try { await run(el, ev); } catch (err) { if (err?.name !== 'AbortError') onError(err, el); } finally { el.removeAttribute?.('aria-busy'); }
  };
  root.addEventListener('click', onClick);
  return () => root.removeEventListener('click', onClick);
}

/**
 * Makes every field, switch and button of a panel unavailable (a phone). Buttons keep their own visible reason. A switch inside an element
 * marked data-phone-ok is left alone: the phone may still use it (a pause switch that is off; a pause is safe from anywhere).
 */
export function lockControls(root) {
  root.querySelectorAll('input, select, textarea').forEach((el) => { el.disabled = true; });
  root.querySelectorAll('button.switch').forEach((el) => {
    if (el.closest('[data-phone-ok]')) return;
    el.setAttribute('aria-disabled', 'true');
    el.disabled = true;
  });
}

/**
 * Tabs whose panel loads when it is first shown. `tabs` = [{ id, label, load: (panelEl) => Promise }]. A failing load draws an error with
 * ONE retry button inside that panel. onShow(id) runs each time a tab is shown after the first. Returns { tabs, ensure(id), reload(id), stale(id) } (stale: draw it again the next time it is shown).
 */
export function lazyTabs({ host, label, tabs, selected, onShow = null }) {
  const panels = new Map();
  const loaded = new Set();
  const draw = async (id) => {
    const panel = panels.get(id);
    const tab = tabs.find((t) => t.id === id);
    if (!panel || !tab) return;
    panel.innerHTML = String(loading({ shape: 'page' }));
    try {
      await tab.load(panel);
      loaded.add(id);
    } catch (err) {
      if (err?.name === 'AbortError') return;
      panel.innerHTML = String(errorBox({ what: errorText(err, T.common.loadFailed), retryAction: 'tab-retry' }));
      problem(T.common.loadFailed);
    }
  };
  const ensure = (id) => (loaded.has(id) ? Promise.resolve() : draw(id));
  const set = createTabs({
    label, selected, tabs: tabs.map((t) => ({ id: t.id, label: t.label, panel: (el) => { panels.set(t.id, el); } })), onSelect: (id) => { scrollSelectedTab(host); ensure(id).then(() => onShow?.(id)); },
  });
  host.append(set.el);
  scrollSelectedTab(host);
  const onRetry = (ev) => { if (ev.target?.closest?.('[data-action="tab-retry"]')) draw(set.selectedId()); };
  host.addEventListener('click', onRetry);
  ensure(set.selectedId());
  return { tabs: set, ensure, reload: (id) => draw(id ?? set.selectedId()), stale: (id) => { loaded.delete(id); }, destroy: () => host.removeEventListener('click', onRetry) };
}
