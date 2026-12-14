// R4-V2 P7-S1: Settings > Accounts. Three tabs (?tab=): Accounts (the "Get set up" list and one card each for YouTube, Instagram and Facebook),
// Phone access (the Tailscale steps, paired phones, and phone review with Telegram) and More tools (the older publishing and assets pages, mounted by bridges/accounts.bridge.js). Contract of settings.route.js (P7-S2): render(bodyEl, rest, params, ctx)
// draws ONLY the body; the route draws the header, the section menu and the save bar. Every action here happens at once (no save bar): connect, disconnect,
// pair. Laptop only for every change: on a phone (ctx.laptop is false) the page shows, read-only, with the reason (src/web/http.js phoneBlocked).
import { html } from '../../core/dom.js';
import { button, attr, plural } from '../../ui/button.js';
import { confirmDialog } from '../../ui/confirm-dialog.js';
import { STRINGS } from '../../strings/en.js';
import { PLATFORMS, accountCard, setupChecklist, isLaptopOnly } from './accounts.model.js';
import { loadAccounts, loadPhone, loadTelegram, startConnect, disconnect, resetTrial } from './accounts.api.js';
import { openTokenDialog } from './accounts.token.js';
import { mountFacebookSwitch } from './facebook-switch.view.js';
import { phoneHtml, telegramHtml, phoneOnPhoneHtml, phoneActions } from './accounts.phone.js';
import { card, chip, lockControls, bindActions, lazyTabs, done, problem, errorText, focusAfter, uid, isWide } from './settings-a.parts.js';

const T = STRINGS.settingsA;
const A = T.accounts;
const TONE = Object.freeze({ connected: 'ok', off: 'off', needs: 'warn' });
const TAB_IDS = Object.freeze(['phone', 'tools']); // ?tab= values besides the first tab

function checklistHtml(list) {
  const rows = list.steps.map((s) => {
    const first = list.next?.id === s.id;
    const cta = s.done ? '' : s.href
      ? button({ label: s.cta, href: s.href, variant: first ? 'neo' : 'quiet', size: 'sm' })
      : button({ label: s.cta, action: 'goto-card', variant: first ? 'neo' : 'quiet', size: 'sm', ariaLabel: `${s.cta}: ${s.label}` });
    return html`<li data-step="${s.id}"${s.target ? html` data-target="${s.target}"` : ''}>${chip({ tone: s.done ? 'ok' : 'off', word: s.done ? A.setup.done : A.setup.todo })}<span class="pp-set-steps__label">${s.label}</span>${cta}</li>`;
  });
  const stepsList = html`<ol class="pp-set-steps">${rows}</ol>`;
  // When all required steps are done the list collapses: a Show button reveals it for users who want to review it.
  if (list.requiredDone) {
    const sub = html`${A.setup.allDone} ${button({ label: A.setup.show, variant: 'quiet', size: 'sm', action: 'show-setup' })}`;
    return card({ id: 'setup', title: A.setup.title, sub, body: html`<div id="pps-setup-steps" hidden>${stepsList}</div>` });
  }
  return card({ id: 'setup', title: A.setup.title, sub: list.next ? html`${A.setup.count.replace('{done}', list.done).replace('{total}', list.total)}` : A.setup.allDone, body: stepsList });
}

/** `open`: the screen is wide (isWide()). On a phone the disclosure stays closed, so the page stays short; its summary still says what is missing. */
function needsHtml(c, open) {
  const notes = A.notes[c.platform] ?? [];
  const missing = c.needs.filter((n) => !n.ok).length;
  const state = missing ? plural(missing, A.needsMissing) : A.needsNone; // never a bare heading: the summary says what is inside
  return html`<details class="pp-set-details"${attr('open', missing && open ? true : null)}><summary><span>${A.needsTitle}</span><span class="pp-set-meta">${state}</span></summary><ul class="pp-set-list">${c.needs.map((n) => html`<li>${chip({ tone: n.ok ? 'ok' : 'warn', word: n.ok ? A.needs.have : A.needs.missing })}<span>${n.text}</span></li>`)}${notes.map((n) => html`<li><span>${n}</span></li>`)}</ul></details>`;
}

function cardHtml(c, open) {
  const err = c.error
    ? html`<div class="pp-set-note" data-tone="warn"><div><p><strong>${c.error.what}</strong></p>${c.error.tryThis ? html`<p>${c.error.tryThis}</p>` : ''}<details class="pp-set-details"><summary>${A.technical}</summary><p class="pp-set-meta">${c.error.technical}</p></details></div></div>`
    : '';
  // signInNote: explains why the Sign in button cannot work (http redirect rejected by Meta).
  const signNote = c.signInNote ? html`<div class="pp-set-note"><p>${c.signInNote}</p></div>` : '';
  const acts = c.actions.map((a) => button({ label: a.label, variant: a.variant, id: uid(`acct-${c.platform}`, a.action), action: `acct-${a.action}`, disabledReason: a.disabledReason }));
  const who = c.link ? html`${c.line} <a href="${c.link}" target="_blank" rel="noopener noreferrer">${A.openPage}</a>` : c.line;
  const body = html`<p class="pp-set-card__sub">${who}</p>${c.expiry ? html`<p class="pp-set-meta" data-tone="${c.expiry.soon || c.expiry.expired ? 'warn' : 'ok'}">${c.expiry.text}</p>` : ''}${err}${signNote}${needsHtml(c, open)}<div class="pp-set-actions" data-platform="${c.platform}">${acts}</div>`;
  return html`<div id="acct-${c.platform}">${card({ id: `acct-${c.platform}-c`, title: c.name, head: chip({ tone: TONE[c.status], word: c.statusWord }), body })}</div>`;
}

export function accountsHtml({ accounts, settings, phone }, opts = {}) {
  const cards = PLATFORMS.map((p) => cardHtml(accountCard(p, accounts?.[p], opts), opts.open ?? true));
  const mode = accounts?.mode ? html`<p class="pp-set-meta">${A.mode.replace('{mode}', A.modes[accounts.mode] ?? accounts.mode)} <a href="#/settings/rules">${A.changeMode}</a></p>` : '';
  return html`${checklistHtml(setupChecklist({ settings, accounts, phone }))}<div class="pp-set-grid">${cards}</div>${mode}`;
}

/** render(bodyEl, rest, params, ctx) -> { destroy } */
export async function render(pageEl, rest, params = {}, ctx = {}, deps = {}) {
  let alive = true;
  let phoneCtl = null;
  let toolsMount = null;
  let fbSwitch = null;
  const readOnly = ctx.laptop === false;
  const opts = { readOnly };
  pageEl.setAttribute('data-screen', 'settings-accounts');
  pageEl.replaceChildren();
  const host = pageEl.ownerDocument.createElement('div');
  pageEl.append(host);

  async function drawAccounts(panel) {
    fbSwitch?.destroy();
    panel.innerHTML = String(accountsHtml(await loadAccounts(deps), { ...opts, open: isWide() }));
    if (readOnly) lockControls(panel);
    // W0.5: the Post to Facebook switch has its own card and its own calls, below the platform cards.
    const slot = pageEl.ownerDocument.createElement('div');
    panel.append(slot);
    fbSwitch = mountFacebookSwitch(slot, { readOnly, ...(deps.fbCall ? { call: deps.fbCall } : {}) });
  }

  async function drawPhone(panel) {
    phoneCtl?.stop();
    let st = null;
    let tg = null;
    try { [st, tg] = await Promise.all([loadPhone(deps), loadTelegram(deps)]); } catch (err) {
      if (!isLaptopOnly(err)) throw err;
      panel.innerHTML = String(phoneOnPhoneHtml());
      return;
    }
    panel.innerHTML = String(html`${phoneHtml(st, opts)}${telegramHtml(tg, opts)}`);
    if (readOnly) lockControls(panel);
    phoneCtl = phoneActions({ panel, readOnly, redraw: () => drawPhone(panel) });
  }

  function closeTools() {
    toolsMount?.destroy();
    toolsMount = null;
  }

  /** "More tools": the older publishing and assets pages (features/bridges/accounts.bridge.js). The bridge draws its own loading and error. */
  async function drawTools(panel) {
    closeTools();
    const mountLegacy = deps.mountLegacy ?? (await import('../bridges/accounts.bridge.js')).mountLegacy;
    if (!alive) return;
    toolsMount = mountLegacy(panel, { view: 'tools' });
  }

  const tabs = lazyTabs({
    host,
    label: A.tabsLabel,
    selected: TAB_IDS.includes(params.tab) ? params.tab : 'accounts',
    tabs: [{ id: 'accounts', label: A.tabs.accounts, load: drawAccounts }, { id: 'phone', label: A.tabs.phone, load: drawPhone }, { id: 'tools', label: A.tabs.tools, load: drawTools }],
  });
  const reloadAccounts = () => tabs.reload('accounts');
  // the card was drawn again: focus goes back to the same account's first button, else the panel
  const backTo = (platform) => focusAfter(host.querySelector('.pp-tabs__panel[data-tab="accounts"]'), `#acct-${platform} [data-action]`);
  const platformOf = (el) => el.closest('[data-platform]')?.getAttribute('data-platform');

  const stopActions = bindActions(pageEl, {
    'show-setup': () => {
      const slot = pageEl.querySelector('#pps-setup-steps');
      if (slot) { slot.hidden = false; slot.querySelector('li')?.querySelector('[data-action], a, button')?.focus?.(); }
    },
    'goto-card': (el) => {
      const target = pageEl.querySelector(`#acct-${el.closest('[data-step]')?.getAttribute('data-target')}`);
      target?.scrollIntoView?.({ block: 'center' });
      target?.querySelector('[data-action]')?.focus({ preventScroll: true });
    },
    'acct-connect': async (el) => {
      // The tab is opened now, inside the click: a pop-up blocker allows a new tab only straight from a click, not after the request below.
      const tab = (deps.open ?? ((...args) => globalThis.open?.(...args)))('about:blank', '_blank');
      if (!tab) { problem(A.signInBlocked, el); return; }
      try {
        tab.opener = null; // the sign-in page gets no handle on this one (what noopener does)
        const url = await startConnect(platformOf(el), deps);
        tab.location.href = url;
      } catch (err) {
        tab.close();
        throw err;
      }
      done(A.signInOpened);
    },
    'acct-disconnect': async (el) => {
      const platform = platformOf(el);
      const name = A.names[platform];
      const ok = await confirmDialog({ title: A.disconnect.title.replace('{name}', name), body: A.disconnect.body.replace('{name}', name), confirmLabel: A.disconnect.confirm, cancelLabel: T.common.cancel, danger: true, opener: el });
      if (!ok) return;
      await disconnect(platform);
      await reloadAccounts();
      backTo(platform);
      done(A.disconnect.said.replace('{name}', name));
    },
    'acct-token': async (el) => {
      const platform = platformOf(el);
      if (await openTokenDialog(platform, { opener: el })) { await reloadAccounts(); backTo(platform); done(A.token.said.replace('{name}', A.names[platform])); }
    },
    'acct-resetTrial': async () => { await resetTrial(); await reloadAccounts(); backTo('instagram'); done(A.trialReset); },
    ...Object.fromEntries(['phone-refresh', 'phone-on', 'phone-off', 'phone-pair', 'phone-remove', 'tg-pair', 'tg-test', 'tg-unpair'].map((name) => [name, (el) => phoneCtl?.actions[name](el)])),
  }, (err, el) => problem(errorText(err), el));

  return { destroy() { alive = false; fbSwitch?.destroy(); phoneCtl?.stop(); closeTools(); stopActions(); tabs.destroy(); } };
}
