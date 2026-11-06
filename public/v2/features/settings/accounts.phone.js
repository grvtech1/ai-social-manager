// R4-V2 P7-S1: the Phone access panel of Accounts: the Tailscale steps, turning phone access on or off, pairing a phone with a one-time code
// (with a countdown that stops by itself), and the list of paired phones. Laptop only: on a phone the panel says so and changes nothing.
import { html } from '../../core/dom.js';
import { button } from '../../ui/button.js';
import { confirmDialog } from '../../ui/confirm-dialog.js';
import { STRINGS } from '../../strings/en.js';
import { phoneSteps, deviceRows, pairingLeft } from './accounts.model.js';
import { setPhoneAccess, startPairing, removeDevice, telegramAction } from './accounts.api.js';
import { card, chip, done, focusAfter, uid } from './settings-a.parts.js';

const T = STRINGS.settingsA;
const P = T.phone;
const TICK_MS = 1000;

const link = (href, text) => html`<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;

function stepsHtml(st) {
  return html`<ol class="pp-set-steps">${phoneSteps(st).map((s) => html`<li>${chip({ tone: s.done ? 'ok' : 'off', word: s.done ? P.done : P.todo })}<span>${s.label}</span></li>`)}
<li>${chip({ tone: 'off', word: P.onPhone })}<span>${P.phoneStep}</span></li></ol>`;
}

function devicesHtml(devices, readOnly) {
  const rows = deviceRows(devices);
  if (!rows.length) return html`<p class="pp-set-card__sub">${P.noDevices}</p>`;
  return html`<ul class="pp-set-rows">${rows.map((d) => html`<li data-device="${d.id}"><span><strong>${d.name}</strong><span class="pp-set-meta">${P.deviceDates.replace('{created}', d.created).replace('{seen}', d.lastSeen)}</span></span>${button({ label: P.remove, variant: 'quiet', size: 'sm', id: uid('phone-remove', d.id), action: 'phone-remove', ariaLabel: P.removeAria.replace('{name}', d.name), disabledReason: readOnly ? T.readOnly.short : undefined })}</li>`)}</ul>`;
}

/** The panel body for GET /api/phone. */
export function phoneHtml(st, { readOnly = false } = {}) {
  const ts = st?.tailscale ?? {};
  const reason = readOnly ? T.readOnly.short : null;
  const canServe = Boolean(ts.running && ts.httpsReady);
  const serving = Boolean(st?.serving);
  const main = serving
    ? button({ label: P.pair, variant: 'neo', action: 'phone-pair', disabledReason: reason ?? (st?.host ? undefined : P.needHost) })
    : button({ label: P.turnOn, variant: 'neo', action: 'phone-on', disabledReason: reason ?? (canServe ? undefined : P.needTailscale) });
  const body = html`<p class="pp-set-card__sub">${P.intro}</p>${stepsHtml(st)}
<p class="pp-set-card__sub">${P.installLine} ${link('https://tailscale.com/download', P.download)} ${link('https://login.tailscale.com/admin/dns', P.dnsLink)}</p>
<div class="pp-set-actions">${main}${serving ? button({ label: P.turnOff, variant: 'quiet', action: 'phone-off', disabledReason: reason ?? undefined }) : ''}${button({ label: P.refresh, variant: 'quiet', icon: 'refresh', action: 'phone-refresh' })}</div>
<div class="pp-set-code" data-slot="code" hidden></div>`;
  return html`${card({ id: 'phone-access', title: P.title, body })}${card({ id: 'phone-devices', title: P.devicesTitle, body: html`${devicesHtml(st?.devices, readOnly)}<p class="pp-set-card__sub">${P.rules}</p>` })}`;
}

/** The Telegram card: the three steps, whether the token and the pairing are done, and the buttons. t = GET /api/telegram. */
export function telegramHtml(t, { readOnly = false } = {}) {
  const G = P.telegram;
  const reason = readOnly ? T.readOnly.short : undefined;
  if (!t || t.error) return card({ id: 'telegram', title: G.title, body: html`<p class="err">${t?.error || G.failed}</p>` });
  const bot = t.botUsername ? G.via.replace('{bot}', t.botUsername) : '';
  const status = t.paired ? html`<p class="pp-set-card__sub">${G.paired.replace('{chat}', t.chatHint).replace('{bot}', bot)}${t.polling ? G.listening : ''}</p>` : '';
  const pairing = t.pairing ? html`<div class="pp-set-note" data-tone="info"><p>${G.code.replace('{code}', t.pairing.code)}</p></div>` : '';
  const body = html`<ol class="pp-set-list"><li><span>${G.step1}</span></li><li>${chip({ tone: t.tokenConfigured ? 'ok' : 'warn', word: t.tokenConfigured ? G.tokenSaved : G.tokenMissing })}<span>${G.step2}</span></li><li><span>${G.step3}</span></li></ol>${status}${pairing}${t.lastError ? html`<p class="err">${t.lastError}</p>` : ''}
<div class="pp-set-actions">${button({ label: t.paired ? G.pairAgain : G.pair, variant: 'secondary', action: 'tg-pair', disabledReason: reason ?? (t.tokenConfigured ? undefined : G.tokenMissing) })}${t.paired ? html`${button({ label: G.test, variant: 'quiet', action: 'tg-test', disabledReason: reason })}${button({ label: G.unpair, variant: 'quiet', action: 'tg-unpair', disabledReason: reason })}` : ''}${button({ label: G.refresh, variant: 'quiet', icon: 'refresh', action: 'phone-refresh' })}</div><p class="pp-set-meta">${G.commands}</p>`;
  return card({ id: 'telegram', title: G.title, sub: G.sub, body });
}

/** Shown on a phone: Pairing stays on the laptop. */
export const phoneOnPhoneHtml = () => card({ id: 'phone-access', title: P.title, body: html`<p class="pp-set-card__sub">${P.onPhoneNote}</p>` });

/** Draws the code box and runs its countdown. Stops by itself when the code ends or the box leaves the page. Returns { stop }. */
export function showCode(box, pairing, { setTimer = setInterval, clearTimer = clearInterval, now = () => new Date() } = {}) {
  box.hidden = false;
  box.innerHTML = String(html`<p>${P.codeOpen} <strong>${pairing.url}</strong> ${P.codeType}</p><p class="pp-set-code__big" aria-label="${P.codeLabel}">${pairing.code}</p><p class="pp-set-meta" data-slot="left"></p><p class="pp-set-meta">${P.codeAfter}</p>`);
  const left = box.querySelector('[data-slot="left"]');
  let timer = null;
  const stop = () => { if (timer !== null) clearTimer(timer); timer = null; };
  const tick = () => {
    if (!left.isConnected) { stop(); return; }
    const text = pairingLeft(pairing.expiresAt, now());
    left.textContent = text;
    if (text === P.codeExpired) stop();
  };
  tick();
  timer = setTimer(tick, TICK_MS);
  return { stop };
}

/** Actions for the panel. ctx = { panel, redraw(), readOnly, onError } . Returns { actions, stop } (stop ends a running countdown). */
export function phoneActions(ctx) {
  let counter = null;
  const stop = () => { counter?.stop(); counter = null; };
  // The panel is drawn again, so the button he pressed is gone: focus goes to the control that now does the next thing (else the panel).
  const redraw = async (...back) => { stop(); await ctx.redraw(); focusAfter(ctx.panel, ...back); };
  return {
    stop,
    actions: {
      'phone-refresh': () => redraw('[data-action="phone-refresh"]'),
      'phone-on': async () => { await setPhoneAccess(true); await redraw('[data-action="phone-pair"]', '[data-action="phone-off"]'); done(P.saidOn); },
      'phone-off': async () => { await setPhoneAccess(false); await redraw('[data-action="phone-on"]'); done(P.saidOff); },
      'phone-pair': async () => {
        const pairing = await startPairing();
        stop();
        counter = showCode(ctx.panel.querySelector('[data-slot="code"]'), pairing);
        ctx.panel.querySelector('.pp-set-code__big')?.setAttribute('tabindex', '-1');
        ctx.panel.querySelector('.pp-set-code__big')?.focus({ preventScroll: true });
      },
      'tg-pair': async () => { await telegramAction('pair'); await redraw('[data-action="tg-pair"]'); done(P.telegram.saidPair); },
      'tg-test': async () => { await telegramAction('test'); await redraw('[data-action="tg-test"]', '[data-action="tg-pair"]'); done(P.telegram.saidTest); },
      'tg-unpair': async () => { await telegramAction('unpair'); await redraw('[data-action="tg-pair"]'); done(P.telegram.saidUnpair); },
      'phone-remove': async (el) => {
        const id = el.closest('[data-device]')?.getAttribute('data-device');
        const ok = await confirmDialog({ title: P.removeTitle, body: P.removeBody, confirmLabel: P.removeConfirm, cancelLabel: T.common.cancel, danger: true, opener: el });
        if (!ok || !id) return;
        await removeDevice(id);
        await redraw('[data-action="phone-pair"]', '[data-action="phone-on"]');
        done(P.saidRemoved);
      },
    },
  };
}
