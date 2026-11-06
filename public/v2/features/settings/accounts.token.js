// R4-V2 P7-S1: the "Paste a token" dialog for Instagram and Facebook. The token is typed into a password field, checked (one line, not empty),
// sent ONCE and then wiped from the field. It is never put into text, a message, an announcement or a log line. Facebook with several Pages
// asks which Page to use (names only come back). Built on pp-dialog; focus starts on the field.
// The rules live in createTokenFlow() (testable without a page): a second Connect press or Enter while a request runs sends nothing, and if the dialog
// is closed while the request runs, the answer still comes out: `finished` says connected when the server connected, so the card is reloaded.
import { html } from '../../core/dom.js';
import { createDialog, dialogButton } from '../../ui/pp-dialog.js';
import { field } from '../../ui/field.js';
import { STRINGS } from '../../strings/en.js';
import { secretCheck } from './secrets.model.js';
import { sendToken } from './accounts.api.js';
import { errorText } from './settings-a.parts.js';

const T = STRINGS.settingsA;

const pagePicker = (pages) => html`<div class="field-box"><label class="field-label" for="tok-page">${T.accounts.token.whichPage}</label><select class="input" id="tok-page">${pages.map((p) => html`<option value="${p.id}">${p.canPost ? p.name : `${p.name} ${T.accounts.token.cannotPost}`}</option>`)}</select></div>`;

/**
 * The state of one connect attempt. submit(raw, pageId) resolves { kind }:
 *   busy (a request is running: nothing was sent), invalid { reason }, choose { pages }, connected, failed { error }.
 * markClosed() says the dialog is gone; `finished` resolves true/false once the dialog is closed AND no request is running.
 */
export function createTokenFlow({ platform, send = sendToken }) {
  let sending = false;
  let closed = false;
  let connected = false;
  let resolveDone;
  const finished = new Promise((resolve) => { resolveDone = resolve; });
  const settle = () => { if (closed && !sending) resolveDone(connected); };
  return {
    finished,
    isSending: () => sending,
    markClosed() { closed = true; settle(); },
    async submit(raw, pageId = null) {
      if (sending) return { kind: 'busy' };
      const check = secretCheck(raw);
      if (!check.ok) return { kind: 'invalid', reason: check.reason };
      sending = true;
      try {
        const result = await send(platform, { token: check.value, pageId });
        if (result.choose) return { kind: 'choose', pages: result.choose };
        connected = true;
        return { kind: 'connected' };
      } catch (err) {
        return { kind: 'failed', error: errorText(err, T.accounts.token.failed) };
      } finally { sending = false; settle(); }
    },
  };
}

/**
 * Opens the dialog. Resolves true when the account was connected, otherwise false. `send` is for tests.
 * @param {'instagram'|'facebook'} platform
 */
export function openTokenDialog(platform, { opener = null, send = sendToken, doc = globalThis.document } = {}) {
  const TK = T.accounts.token;
  const flow = createTokenFlow({ platform, send });
  const dlgRef = { current: null };

  const input = () => dlgRef.current.bodyEl.querySelector('#tok-input');
  // The message sits INSIDE the dialog with role="alert": a live region outside an open modal is not spoken. The field points at it (next to its
  // own hint) and takes focus.
  const message = (text) => {
    const box = dlgRef.current.bodyEl.querySelector('#tok-msg');
    box.textContent = text;
    const field = input();
    const ids = (field.getAttribute('aria-describedby') ?? '').split(' ').filter((id) => id && id !== 'tok-msg');
    if (text) ids.push('tok-msg');
    if (ids.length) field.setAttribute('aria-describedby', ids.join(' ')); else field.removeAttribute('aria-describedby');
    if (text) field.focus();
  };

  async function connect() {
    if (flow.isSending()) return;
    message('');
    input().removeAttribute('aria-invalid');
    const cancelBtn = cancel;
    cancelBtn.disabled = true; // the request is running: closing now would hide the answer
    go.setAttribute('aria-busy', 'true');
    const r = await flow.submit(input().value, dlgRef.current.bodyEl.querySelector('#tok-page')?.value ?? null);
    cancelBtn.disabled = false;
    go.removeAttribute('aria-busy');
    if (r.kind === 'invalid') { input().setAttribute('aria-invalid', 'true'); message(r.reason); } else if (r.kind === 'failed') message(r.error);
    else if (r.kind === 'choose') {
      dlgRef.current.bodyEl.querySelector('[data-slot="tok-pages"]').innerHTML = String(pagePicker(r.pages));
      dlgRef.current.bodyEl.querySelector('#tok-page').focus();
    } else if (r.kind === 'connected') dlgRef.current.close(true);
  }

  const cancel = dialogButton(doc, { label: T.common.cancel, variant: 'quiet', role: 'cancel', onClick: () => dlgRef.current.close(false) });
  const go = dialogButton(doc, { label: TK.connect, variant: 'primary', role: 'confirm', onClick: () => connect() });
  dlgRef.current = createDialog({
    doc,
    title: TK.title[platform],
    footer: [cancel, go],
    onClose: () => { const el = dlgRef.current.bodyEl.querySelector('#tok-input'); if (el) el.value = ''; flow.markClosed(); },
    content: (body) => {
      body.innerHTML = String(html`<p class="pp-set-card__sub">${TK.help[platform]}</p>${field({ id: 'tok-input', label: TK.label, type: 'password', hint: TK.hint, attrs: { autocomplete: 'new-password', spellcheck: 'false' } })}<div data-slot="tok-pages"></div><p class="err" id="tok-msg" role="alert"></p>`);
    },
    opener,
  });
  dlgRef.current.open();
  // Enter in the field is the same as the Connect button (the key is one line, so Enter never means a new line)
  input()?.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); connect(); } });
  return flow.finished;
}
