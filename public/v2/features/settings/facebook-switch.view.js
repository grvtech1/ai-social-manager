// W0.5: the "Post to Facebook" card in Settings > Accounts. A visible On/Off state, one button to flip it, and one button for the
// eligibility check. Turning off first shows what will not go out (the preflight) and waits for his click; nothing is automatic.
import { html } from '../../core/dom.js';
import { announce } from '../../core/a11y.js';
import { button } from '../../ui/button.js';
import { confirmDialog } from '../../ui/confirm-dialog.js';
import { FB_SWITCH as T } from '../../strings/en.fb-switch.js';
import { card, chip, bindActions, done, problem, errorText } from './settings-a.parts.js';
import { switchModel } from './facebook-switch.model.js';
import { loadSwitch, loadPreflight, loadEligibility, turnOff, turnOn } from './facebook-switch.api.js';

export function facebookSwitchHtml(status, { readOnly = false } = {}) {
  const m = switchModel(status);
  if (!m) return card({ id: 'fbsw', title: T.title, body: html`<p class="pp-set-meta">${T.unavailable}</p>` });
  const rows = m.skippedRows.length ? html`<ul class="pp-set-list">${m.skippedRows.map((r) => html`<li><span>${r}</span></li>`)}</ul>` : '';
  const flip = button({ label: m.toggleLabel, variant: m.on ? 'quiet' : 'neo', id: 'fbsw-toggle', action: 'fb-switch-toggle', disabledReason: readOnly ? T.readOnly : undefined });
  const check = button({ label: T.checkButton, variant: 'quiet', id: 'fbsw-check', action: 'fb-switch-check' });
  const body = html`<p class="pp-set-card__sub">${m.note}</p>${m.skippedLine ? html`<p class="pp-set-meta">${m.skippedLine}</p>${rows}` : ''}<div class="pp-set-actions">${flip}${check}</div><p class="pp-set-meta">${T.checkHint}</p><p class="pp-set-meta" id="fbsw-result"</p>`;
  return card({ id: 'fbsw', title: m.heading, head: chip({ tone: m.tone, word: m.on ? T.on : T.off }), body });
}

/** Draws the card into `host` and listens for its two buttons. Returns { ready, destroy }. `deps.call` is the tests' stand-in for the server. */
export function mountFacebookSwitch(host, { readOnly = false, ...deps } = {}) {
  let alive = true;
  async function draw() {
    let status = null;
    try { status = await loadSwitch(deps); } catch (err) { if (err?.name === 'AbortError') return; }
    if (alive) host.innerHTML = String(facebookSwitchHtml(status, { readOnly }));
  }
  const flip = async (el) => {
    const now = await loadSwitch(deps);
    if (now.on) {
      const pre = await loadPreflight(deps);
      const yes = await confirmDialog({ title: T.confirmTitle, body: pre.message, confirmLabel: T.confirmButton, cancelLabel: T.cancel, opener: el });
      if (!yes) return;
      await turnOff(deps);
      done(T.saidOff);
    } else {
      await turnOn(deps);
      done(T.saidOn);
    }
    await draw();
    host.querySelector('#fbsw-toggle')?.focus?.({ preventScroll: true });
  };
  const check = async () => {
    const answer = await loadEligibility(deps);
    const out = host.querySelector('#fbsw-result');
    if (out) out.textContent = answer.message;
    announce('polite', answer.message);
  };
  const stop = bindActions(host, { 'fb-switch-toggle': flip, 'fb-switch-check': check }, (err, el) => problem(errorText(err), el));
  return { ready: draw(), destroy() { alive = false; stop(); } };
}
