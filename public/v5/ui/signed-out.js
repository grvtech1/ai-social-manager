// The slip at the top of any page while the app does not know this browser (core/signed-out.js): what happened, and what he does.
import { html } from '../core/html.js';
import { createSignIn, tokenIn, unsavedWatch } from '../core/signed-out.js';
import { SIGNED_OUT as S } from '../strings/en.signed-out.js';

export const signedOutView = (kind) => (kind ? html`<p>${S[kind]}</p>${kind === 'unpaired' ? html`<a class="btn sm" href="/pair">${S.pair}</a>` : ''}` : '');

/** Puts the slip before `view` and listens to the page's own requests. api, onRefused, setToken: v2/core/dom.js. */
export function mountSignedOut(view, { api, onRefused, setToken, doc = globalThis.document, win = globalThis.window } = {}) {
  try {
    win.sessionStorage.removeItem('asm-sign-in-reload'); // the app has opened: the "Sign-in needed" page may open by itself again (public/js/sign-in-wait.js)
  } catch {
    // this browser keeps nothing for the page: there is no mark either
  }
  const slot = doc.createElement('div');
  slot.className = 'signed-out';
  slot.setAttribute('role', 'alert');
  view.before(slot);
  const signIn = createSignIn({
    look: () => api('GET', '/api/jobs?status=running'),
    renew: async () => {
      try {
        const token = tokenIn(await (await win.fetch('/', { cache: 'no-store', signal: AbortSignal.timeout(15_000) })).text());
        if (token) setToken(token);
        return Boolean(token);
      } catch {
        return false; // the app does not answer: it is asked again
      }
    },
    reload: () => {
      win.history.replaceState(null, '', win.location.pathname + win.location.hash); // as in public/js/sign-in-wait.js: a reload must not bring a link's /?ui=1 with it
      win.location.reload();
    },
    unsaved: unsavedWatch({ win, doc }),
    paint: (kind) => { slot.dataset.kind = kind ?? ''; slot.innerHTML = String(signedOutView(kind)); },
  });
  onRefused(signIn.refused);
  doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'visible') signIn.seen(); });
}
