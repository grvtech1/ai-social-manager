// App v5: links the app builds itself, and sentences with a link inside them. Pure: no DOM.
// An address is never made from text that someone typed or the server sent: the look number must be 1, 2 or 3, and a field address comes
// from the Settings model (an unknown field is just "#/settings").
import { esc, raw } from '../core/html.js';
import { fieldHref, keyHref } from '../features/settings/settings.model.js';
import { withReturn } from '../core/return-target.js';

/** The address that switches this browser to look 1, 2 or 3 (the server sets a cookie and answers with the page). null for anything else. */
export function uiHref(value) {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^[123]$/.test(value) ? Number(value) : NaN;
  return [1, 2, 3].includes(n) ? `/?ui=${n}` : null;
}

// Sentences of the new screens that send him to Settings: the words stay where they are (en.js); the phrase that
// names the place becomes the link. test/v5-settings-links.test.js fails when a sentence names one of these places without a phrase here.
// Every place is in this look, but one: sentences other slices of the UI3 parity work own still name "the older app".
const REEL_CHECK = fieldHref('engineReels.enabled'); // the switch, with the 3D check card under it
export const LINKS = Object.freeze({
  'Settings, under Accounts': '#/settings/accounts',
  'Edit your recording': '#/recording',
  'the older app': uiHref(2), // where the voice and the older video page still live
  'Join recordings by themselves': fieldHref('aiEdit.fromRecorder'), // the switch that sends a take's sound to Kaggle (the Record screen says so)
  'Turn on Kaggle in Settings': fieldHref('cloud.enabled'), // why a recording waits on Edit (src/content/recording-route.js)
  'Timing for your recordings': fieldHref('production.timing.method'),
  'How takes are joined': fieldHref('aiEdit.engine'),
  'the Kaggle switch in Settings': fieldHref('cloud.enabled'), // the cloud switch (the Record screen says a video made in the cloud goes there)
  'Settings, under Stop and pause': '#/settings/safety',
  'Settings, under Posting rules': fieldHref('publishing.platforms'),
  'Settings, turn on: Show editor cards in the video': fieldHref('production.editorCards'),
  'Settings, under 3D and paper reels': fieldHref('engineReels.shotPromotion'),
  'Turn on 3D reels in Settings': fieldHref('engineReels.enabled'), // the server's own Fix line for a 3D look that is switched off (src/looks/availability.js)
  'open Settings and run the checks': REEL_CHECK,
  // The other Fix lines of a look that needs set-up (src/looks/availability.js), each at its own place
  'the presenter for new videos in Settings': fieldHref('presenter.defaultMode'),
  'Add the Kaggle sign-in in Settings': keyHref('kaggle_api_token'),
  'Turn on Paper drawing in Settings': fieldHref('risoReels.enabled'),
  'Choose a pack in Settings, under Backups and repairs': '#/settings/operations?field=riso', // the pack card of the Operations group (a part, not a setting)
  'Finish the 3D set-up in Settings': REEL_CHECK,
});

const PHRASES = Object.keys(LINKS);

function pieces(text, back) {
  let first = null;
  for (const phrase of PHRASES) {
    const at = text.indexOf(phrase);
    if (at >= 0 && (first === null || at < first.at)) first = { at, phrase };
  }
  if (first === null) return [esc(text)];
  const link = `<a class="tlink" href="${esc(withReturn(LINKS[first.phrase], back))}">${esc(first.phrase)}</a>`;
  return [esc(text.slice(0, first.at)), link, ...pieces(text.slice(first.at + first.phrase.length), back)];
}

/**
 * A sentence as markup: every known phrase becomes a link, the rest is escaped text. Words are never changed.
 * `back` (core/return-target.js makeReturn): where he came from. A link into the new Settings carries it, so Settings can offer "Back to shot 3"
 * and "Save and go back"; a link to the older look never does, and a value that is not accepted is dropped.
 */
export const linked = (text, options) => raw(pieces(String(text ?? ''), options?.back ?? null).join(''));
