// App v5 Settings: reads what the line beside the page's name needs (the stop and the pauses, the sign-ins) and writes it. Reads only; a read that fails
// leaves its part out: the line never claims what the app did not say. The way to each thing is a press the search already knows (data-find).
import { html } from '../../core/html.js';
import { READ_PATHS } from './accounts.api.js';
import { readAccounts } from './accounts.model.js';
import { loadOps } from './safety.api.js';
import { readOps } from './safety.model.js';
import { startLines } from './start.model.js';

const nowView = (lines) => html`${lines.map(({ text, find, link }) => html`<span class="set-now-line"${link ? html` data-waits` : ''}>${text}${link ? html` <button type="button" class="tlink" data-find="${find}">${link}</button>` : ''}</span>`)}`;

export function mountStart({ view, request, isAlive }) {
  let known = {};
  let asked = 0;
  const redraw = () => { const slot = view.querySelector('#set-now'); if (slot) slot.innerHTML = String(nowView(startLines(known))); };
  const part = async (read) => { try { return await read(); } catch { return null; } };
  return {
    redraw,
    async show() {
      const mine = ++asked;
      const [ops, cards] = await Promise.all([part(async () => readOps(await loadOps(request))), part(async () => readAccounts(await request('GET', READ_PATHS.accounts)))]);
      if (!isAlive() || mine !== asked) return;
      known = { ops, platforms: cards && Object.values(cards) };
      redraw();
    },
  };
}
