// App v5: links the app builds itself, and sentences with a link inside them. Pure: no DOM.
// An address is never made from text that someone typed or the server sent: the look number must be 1, 2 or 3, a Settings section must be
// one of the older sections, and a field address comes from the Settings model (an unknown field is just "#/settings").
import { esc, raw } from '../core/html.js';
import { fieldHref } from '../features/settings/settings.model.js';

/** The address that switches this browser to look 1, 2 or 3 (the server sets a cookie and answers with the page). null for anything else. */
export function uiHref(value) {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^[123]$/.test(value) ? Number(value) : NaN;
  return [1, 2, 3].includes(n) ? `/?ui=${n}` : null;
}

const OLDER_SECTIONS = Object.freeze(['accounts', 'brand', 'voice', 'ai', 'rules', 'system']); // the sections of the older Settings page
const TAB = /^[a-z][a-z-]{0,23}$/;

/**
 * The older look at one of its Settings sections (and tab). The part after # is a hope, not a promise: the server answers the switch
 * with a redirect to "/", and a browser may or may not keep the part after # through it. Without it the older look opens on its first page.
 */
export function olderSettingsHref(section, { tab } = {}) {
  const base = uiHref(2);
  if (typeof section !== 'string' || !OLDER_SECTIONS.includes(section)) return base;
  return `${base}#/settings/${section}${typeof tab === 'string' && TAB.test(tab) ? `?tab=${tab}` : ''}`;
}

// Sentences of the new screens that send him to Settings or to Publishing tools: the words stay where they are (en.js); the phrase that
// names the place becomes the link. test/v5-settings-links.test.js fails when a sentence names one of these places without a phrase here.
// Accounts and Publishing tools are not built in the new look yet (slice C of the UI3 parity work): they link to the older Settings, Accounts
// (Publishing tools to its own tab there, the address the older look itself uses). The older look's own 'New screens' link is hidden below 64rem
// on purpose (class nv in the older page bar): the new look is a laptop look first.
// The reel engine's check card is not built in the new look yet either: that link goes to the older Reel engine tab.
export const LINKS = Object.freeze({
  'Settings, under Accounts': olderSettingsHref('accounts'),
  'Publishing tools': olderSettingsHref('accounts', { tab: 'tools' }),
  'Settings, under Publishing rules': fieldHref('publishing.platforms'),
  'Settings, turn on: Show editor cards in the video': fieldHref('production.editorCards'),
  'Settings, Reel engine': fieldHref('engineReels.shotPromotion'),
  'open Settings and run the checks': olderSettingsHref('voice', { tab: 'reel' }),
});

const PHRASES = Object.keys(LINKS);

function pieces(text) {
  let first = null;
  for (const phrase of PHRASES) {
    const at = text.indexOf(phrase);
    if (at >= 0 && (first === null || at < first.at)) first = { at, phrase };
  }
  if (first === null) return [esc(text)];
  const link = `<a class="tlink" href="${esc(LINKS[first.phrase])}">${esc(first.phrase)}</a>`;
  return [esc(text.slice(0, first.at)), link, ...pieces(text.slice(first.at + first.phrase.length))];
}

/** A sentence as markup: every known phrase becomes a link, the rest is escaped text. Words are never changed. */
export const linked = (text) => raw(pieces(String(text ?? '')).join(''));
