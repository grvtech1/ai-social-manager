// The app was started again since this page was opened. Each start makes a new key (src/web/session.js), so this browser is signed out until he opens the app
// from its icon once; that signs in every page of this browser. This page waits for it, then goes on. Nothing here can sign in, and no key passes here.
const LOOK_MS = 5_000;

/** The token of a page the app has just sent, or ''. */
export const tokenIn = (markup) => /<meta name="csrf-token" content="([\w-]+)">/.exec(markup)?.[1] ?? '';

/**
 * -> unsaved(): could something of his be lost if the page was read again? What the page itself guards, and anything he typed or ticked since it was opened:
 * a screen may hold that in memory only (a reply he has not sent), so the fields on the page cannot tell. Two do not count: a search, and a field with
 * data-guarded. Its screen counts what he typed there until it is saved, also when it has moved into a message.
 */
export function unsavedWatch({ win, doc }) {
  let typed = false;
  doc.addEventListener('input', ({ target }) => { if (target?.type !== 'search' && target?.dataset?.guarded === undefined) typed = true; }, { capture: true });
  return () => typed || !win.dispatchEvent(new win.Event('beforeunload', { cancelable: true }));
}

/**
 * look(): a small read, refused while signed out; renew(): fetches the new token -> true when it is there; reload(); unsaved(); paint(kind): 'restarted' (open the
 * app from its icon), 'unpaired' (a phone) or null. -> { refused(err): each refused request of the page, seen(): he came back to this tab }.
 */
export function createSignIn({ look, renew, reload, unsaved, paint, timers = globalThis }) {
  let away = null;
  let timer = null;
  let busy = false;
  const say = (kind) => { if (away !== kind) { away = kind; paint(kind); } };
  const later = () => { timer = timers.setTimeout(again, LOOK_MS); };

  async function goOn() {
    if (!await renew()) { later(); return; }
    if (unsaved()) say(null);
    else reload();
  }
  async function again() {
    if (busy) return;
    busy = true;
    timers.clearTimeout(timer);
    try {
      await look().then(goOn, later); // refused, or no answer: he has not opened it yet
    } finally {
      busy = false;
    }
  }

  return Object.freeze({
    refused(err) {
      if (err?.code === 'phone_unpaired') say('unpaired');
      else if (err?.code === 'unauthenticated' && !away) { say('restarted'); later(); }
      else if (err?.code === 'csrf' && !away) renew(); // a paired phone is still signed in, only its page is old: the next press works
    },
    seen() { if (away === 'restarted') again(); },
  });
}
