// Settings > Voice and video > Reel engine: the status card under the 3D reels switch. The switch itself is a field (settings-b.fields.js, voice.reel),
// so it saves with the page's save bar and Ctrl+S like every other switch. This card reads GET /api/engine-reels/status (laptop only) and says, with an
// icon AND a word (never colour alone): Ready, Switch is off, Not set up yet (what is missing), Could not check, or Only on the laptop (a phone).
// It draws no live region of its own: after a save it says the new state through the page's polite region (ctx.say).
// Section contract (voice.view.js calls it as a tab's `extra`): reelCards(panelEl, ctx) -> the function that stops listening. ctx: { api, laptop, say, paint? }.
import { html, mount } from '../../core/dom.js';
import { attr } from '../../ui/button.js';
import { STRINGS } from '../../strings/en.js';
import { appendCards } from './settings-b.form.js';
import { chip } from './settings-a.parts.js';
import { describeReel, reelState, REEL_PATH } from './reel.model.js';

const W = STRINGS.settingsB.reel;
const STATUS_URL = '/api/engine-reels/status';
const SAVED_EVENT = 'app:settings-changed'; // settings.route.js sends it after a save
const SWITCH_ID = `pps-${REEL_PATH.replace(/[^a-z0-9]+/gi, '-')}`; // the same id settings-b.form.js gives the switch (idFor)

const SPEAK_AFTER_MS = 1200;

const soft = (promise) => promise.catch(() => null); // a failed or refused (401, 403) call is "could not check", never a scary message

// The card's whole inside: its heading and then one line each, all direct children of the card so the card's own spacing applies.
const inside = (rows) => html`<h3 class="pps-card-h" id="pps-reel-h">${W.title}</h3>${rows}`;
const classicLine = () => { // the address stays on one line: a phone must not break "/?ui=1" in two
  const [before, after] = W.classic.split('{address}');
  return html`<p class="hint">${before}<code class="pps-nowrap">${W.address}</code>${after}</p>`;
};
const checking = () => inside(html`<p class="hint" id="pps-reel-status">${W.checking}</p>`);
const answer = (d, laptop) => inside(html`<p class="pps-status-line" id="pps-reel-status">${chip({ tone: d.tone, word: d.word })}</p>
<p class="hint" id="pps-reel-note"${attr('hidden', d.note ? null : true)}>${d.note}</p>${d.showWhere ? html`<p class="hint">${W.where}</p>` : ''}${laptop ? classicLine() : ''}`);

/** The card under the switch. Returns the function that stops listening. */
export function reelCards(panel, ctx) {
  const paint = ctx.paint ?? mount;
  const root = appendCards(panel, html`<section class="pps-card" aria-labelledby="pps-reel-h"></section>`, { paint: ctx.paint });
  const card = root.querySelector('section');
  paint(card, checking());
  const hint = panel.querySelector(`#${SWITCH_ID}-hint`) ? `${SWITCH_ID}-hint ` : '';
  panel.querySelector(`#${SWITCH_ID}`)?.setAttribute('aria-describedby', `${hint}pps-reel-status pps-reel-note`);
  let alive = true;
  let newest = 0; // the answer of the latest check wins; one that arrives late is dropped
  let lastWord = null; // what the card said last: only a change after a save is spoken
  let timer = null;

  async function check({ afterSave = false } = {}) {
    const mine = ++newest;
    const status = ctx.laptop ? await soft(ctx.api('GET', STATUS_URL)) : null; // a phone is not asked: the route is the laptop's
    if (!alive || mine !== newest) return;
    const d = describeReel(reelState({ laptop: ctx.laptop, status }), W);
    paint(card, answer(d, ctx.laptop));
    const changed = afterSave && lastWord !== null && d.word !== lastWord;
    lastWord = d.word;
    // The page says "Saved." first; a newer sentence cancels one still waiting (a11y.js announce), so this one comes after a pause and only when the card changed.
    if (changed) { clearTimeout(timer); timer = setTimeout(() => ctx.say('polite', W.said.replace('{state}', d.word)), SPEAK_AFTER_MS); }
  }

  check();
  const onSaved = () => check({ afterSave: true });
  globalThis.addEventListener?.(SAVED_EVENT, onSaved);
  return () => {
    alive = false;
    clearTimeout(timer);
    globalThis.removeEventListener?.(SAVED_EVENT, onSaved);
  };
}
