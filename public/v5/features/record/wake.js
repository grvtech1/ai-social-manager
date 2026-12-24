// UI3 step 6: keeps the screen awake while a script is on it (a phone or laptop would dim in the middle of a line). The browser call is injected:
// request() -> Promise<lock> or null when the browser has none. Never an error for him: the screen says "on" or "off".

export function createWake({ request, doc, onChange = () => {} }) {
  let lock = null;
  let asking = false;
  let gone = false;
  let status = null; // null = not asked yet, 'on' or 'off'
  const say = (next) => { if (next !== status) { status = next; onChange(next); } };
  const onVisible = () => (doc.visibilityState === 'visible' ? hold() : undefined);

  async function hold() {
    if (gone || asking || lock) return;
    if (typeof request !== 'function') { say('off'); return; }
    asking = true;
    try {
      const got = await request();
      if (gone) { await got?.release?.().catch?.(() => {}); say('off'); return; }
      if (!got) { say('off'); return; }
      lock = got;
      got.addEventListener?.('release', () => { lock = null; say('off'); });
      say('on');
    } catch {
      say('off');
    } finally {
      asking = false;
    }
  }
  doc.addEventListener('visibilitychange', onVisible);

  return Object.freeze({
    hold,
    state: () => status,
    async release() {
      gone = true;
      doc.removeEventListener('visibilitychange', onVisible);
      const had = lock;
      lock = null;
      try { await had?.release?.(); } catch { /* it was already let go */ }
      say('off');
    },
  });
}
