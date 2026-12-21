// App v5 (UI3 Settings slice C1): phone access (Tailscale steps, pairing code), the paired phones and Telegram as markup. Pure: state in, markup out
// (core/html.js escapes every value, so a hostile phone name is only text). Phone access and Telegram are laptop only: on a phone each card is a heading
// and one sentence, and the app is never asked about them. Nothing here carries a style attribute (the CSP blocks it).
import { html } from '../../core/html.js';
import { accounts as S } from '../../strings/en.accounts.js';
import { fill } from './accounts.model.js';
import { phoneSteps, pairingEnds } from './accounts.phone.model.js';
import { button, reasonLine, chip, messageView, partLine, confirmView, headView } from './accounts.parts.js';

const onLaptop = (id, title, words = S.onlyLaptop) => html`${headView(id, title, '')}<p class="acc-line">${words}</p>`;

function codeBox(pairing, { now, timeZone }) {
  if (!pairing) return '';
  if (Date.parse(pairing.expiresAt) <= now.getTime()) return html`<p class="acc-line" role="status">${S.phone.codeGone}</p>`;
  const P = S.phone;
  return html`<div class="acc-code" role="group" aria-labelledby="acc-code-h"><h4 id="acc-code-h" tabindex="-1" data-fid="code">${P.codeTitle}</h4><p>${P.codeOpen} <strong>${pairing.url}</strong> ${P.codeType}</p><p class="acc-code-big">${pairing.code}</p><p class="set-hint">${fill(P.codeEnds, { time: pairingEnds(pairing.expiresAt, timeZone) })}</p><p class="set-hint">${P.codeAfter}</p>${button({ act: 'pair-hide', fid: 'pair-hide', label: P.hideCode, small: true })}</div>`;
}

/** Phone access: the Tailscale steps, turning it on or off, and one pairing code per press (shown with the time it ends: no countdown, no timer). */
export function phoneRegion(state, ctx) {
  const P = S.phone;
  if (ctx.phone) return onLaptop('phone', P.title, P.onlyOnLaptop);
  const section = state.phone;
  if (!section.data) return html`${headView('phone', P.title, '')}${partLine(section, { words: P.notKnown, id: 'phone' })}${messageView(state.message, 'phone')}`;
  const p = section.data;
  const locked = state.busy !== null;
  const canServe = p.tailscale.running && p.tailscale.httpsReady;
  const steps = phoneSteps(p).map((s) => html`<li>${chip(s.done ? 'ok' : 'off', s.done ? P.done : P.todo)} <span>${s.label}</span></li>`);
  const main = p.serving
    ? html`<span class="acc-btn">${button({ act: 'pair', fid: 'pair', label: P.pair, primary: true, locked, busy: state.busy === 'pairing' })}</span><span class="acc-btn">${button({ act: 'serve-off', fid: 'serve-off', label: P.turnOff, locked, busy: state.busy === 'serve' })}</span>`
    : html`<span class="acc-btn">${button({ act: 'serve-on', fid: 'serve-on', label: P.turnOn, primary: true, locked: locked || !canServe, busy: state.busy === 'serve', why: canServe ? null : P.needTailscale, whyId: 'acc-why-serve' })}${reasonLine('acc-why-serve', canServe ? null : P.needTailscale)}</span>`;
  return html`${headView('phone', P.title, '')}<p class="acc-line">${P.intro}</p><ol class="acc-steps">${steps}<li>${chip('off', P.onPhone)} <span>${P.phoneStep}</span></li></ol><div class="acc-act">${main}</div>${codeBox(state.pairing, ctx)}${messageView(state.message, 'phone')}`;
}

/** The paired phones: a name and two days each, with Remove (a confirm that starts on Cancel). Never the person's login or any key. */
export function devicesRegion(state, ctx) {
  const P = S.phone;
  if (ctx.phone) return onLaptop('devices', P.devicesTitle);
  const section = state.phone;
  if (!section.data) return html`${headView('devices', P.devicesTitle, '')}${partLine(section, { words: P.notKnown, id: 'devices' })}${messageView(state.message, 'devices')}`;
  const locked = state.busy !== null;
  const rows = section.data.devices.map((d) => html`<li class="acc-device"><span class="acc-dev-text"><strong>${d.name || P.unnamed}</strong><span class="set-hint">${fill(P.deviceDates, { created: d.created || P.neverUsed, seen: d.seen || P.neverUsed })}</span></span>${button({ act: 'device-remove', fid: `device-remove:${d.id}`, label: P.remove, small: true, locked, busy: state.busy === `remove:${d.id}`, extra: html` data-device="${d.id}" aria-label="${fill(P.removeAria, { name: d.name || P.unnamed })}"` })}</li>`);
  const sure = state.confirm?.kind === 'remove'
    ? confirmView({ kind: 'remove', title: fill(P.removeTitle, { name: state.confirm.name || P.unnamed }), body: P.removeBody, confirmLabel: P.removeConfirm }) : '';
  return html`${headView('devices', P.devicesTitle, '')}${rows.length ? html`<ul class="acc-devices">${rows}</ul>` : html`<p class="acc-line">${P.noDevices}</p>`}<p class="set-hint">${P.rules}</p>${sure}${messageView(state.message, 'devices')}`;
}

/** Telegram: the three steps, whether the bot token and the pairing are done, and the buttons. The app's own error text is only a plain "a problem". */
export function telegramRegion(state, ctx) {
  const G = S.telegram;
  if (ctx.phone) return onLaptop('telegram', G.title);
  const section = state.telegram;
  if (!section.data) return html`${headView('telegram', G.title, '')}${partLine(section, { words: G.notKnown, id: 'telegram' })}${messageView(state.message, 'telegram')}`;
  const t = section.data;
  const locked = state.busy !== null;
  const bot = t.botUsername ? fill(G.via, { bot: t.botUsername }) : '';
  const status = t.paired ? html`<p class="acc-line">${t.chatHint ? fill(G.paired, { chat: t.chatHint, bot }) : G.pairedNoHint}${t.polling ? G.listening : ''}</p>` : '';
  const code = t.pairingCode ? html`<div class="set-note" data-tone="info"><p>${fill(G.code, { code: t.pairingCode })}</p></div>` : '';
  const sure = state.confirm?.kind === 'tg-unpair' ? confirmView({ kind: 'tg-unpair', title: G.unpairTitle, body: G.unpairBody, confirmLabel: G.unpairConfirm }) : '';
  const noToken = t.tokenConfigured ? null : G.tokenMissing;
  const buttons = html`<span class="acc-btn">${button({ act: 'tg-pair', fid: 'tg-pair', label: t.paired ? G.pairAgain : G.pair, primary: !t.paired, locked: locked || !t.tokenConfigured, busy: state.busy === 'tg:pair', why: noToken, whyId: 'acc-why-tg' })}${reasonLine('acc-why-tg', noToken)}</span>${t.paired ? html`<span class="acc-btn">${button({ act: 'tg-test', fid: 'tg-test', label: G.test, locked, busy: state.busy === 'tg:test' })}</span><span class="acc-btn">${button({ act: 'tg-unpair', fid: 'tg-unpair', label: G.unpair, locked, busy: state.busy === 'tg:unpair' })}</span>` : ''}`;
  return html`${headView('telegram', G.title, chip(t.paired ? 'ok' : 'off', t.paired ? G.statePaired : G.stateNot))}<p class="acc-line">${G.sub}</p><ol class="acc-steps"><li><span>${G.step1}</span></li><li>${chip(t.tokenConfigured ? 'ok' : 'warn', t.tokenConfigured ? G.tokenSaved : G.tokenMissing)} <span>${G.step2}</span></li><li><span>${G.step3}</span></li></ol>${status}${code}${t.problem ? html`<p class="set-hint" data-tone="warn">${G.problem}</p>` : ''}<div class="acc-act">${buttons}</div><p class="set-hint">${G.commands}</p>${sure}${messageView(state.message, 'telegram')}`;
}
