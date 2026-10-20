// Frame one (20 Oct 2026, review 125). The first second decides the swipe: his videos lose 54–78 % of viewers in
// the first 3 s (views audit, 20 Oct). Frame one should show his face or something moving, with a short promise on
// screen, and the first words should be the stake. A greeting ("namaste doston", "hello everyone") spends that
// second on nothing. Advice, never a blocker.
import { presenterMode } from '../content/presenter.js';
import { hookLineOf } from './hook.js';

// A greeting or a warm-up at the very start: hi/hello, namaste, welcome back, "doston", "aaj ki video mein".
// Not a greeting: "Dost ne pucha…" ("doston" and "dosto" only), "Everyone uses it wrong" (a hook; "Everyone," is).
export const GREETING = /^\s*(?:(?:hi+|hello|hey|namaste|namaskar|namaskaar|salaam|assalam[ou]? ?alaikum|good (?:morning|afternoon|evening)|welcome(?: back)?|what'?s up|wass?up|kya haal(?: hai)?|kaise ho|(?:toh? )?doston?|aaj ki (?:is )?video (?:mein|me)|is video (?:mein|me)|in (?:this|today'?s) video)\b|(?:guys|friends|everyone)\s*[,!]|नमस्ते|नमस्कार|दोस्तों|हेलो|हाय|आज की वीडियो)/i;
// A clip that plays from the first frame (a still card is not one).
const MOVING_CLIPS = new Set(['stock', 'recording', 'page', 'motion', 'ai']);
const LABEL = 'First frame: a face or movement, a promise on screen, no greeting';

/** One QC check of frame one: his face or movement, the promise line on screen, and no greeting first. */
export function firstFrameCheck(pkg, settings) {
  const first = pkg.scenes[0];
  const said = String(first?.narration ?? '').trim();
  // The greeting as he says it: up to the first pause mark, at most four words ("Namaste doston").
  const greeting = GREETING.test(said) ? said.split(/[,!?.।]/)[0].split(/\s+/).slice(0, 4).join(' ') : null;
  // His photo, camera clip or avatar opens the video (a face-first video always opens on his face).
  const face = presenterMode(pkg) !== 'none';
  // Without a face: the hook card slams in (motion "dynamic"), or a clip plays from the start.
  const moving = !face && (settings.production.motion === 'dynamic' || MOVING_CLIPS.has(first?.broll?.kind));
  const line = String(hookLineOf(pkg) ?? '').trim();
  const misses = [];
  if (greeting) misses.push(`the first words are a greeting ("${greeting}"): that second goes to nothing, start with the stake`);
  if (!face && !moving) misses.push('frame one is a still card, with no face and no movement (open on your face, or set Setup → Production → Motion to dynamic)');
  if (!line) misses.push('no promise line on screen in frame one (the hook card or the white box needs its text)');
  return misses.length
    ? { id: 'hook.first_frame', group: 'Hook', label: LABEL, status: 'warn', detail: misses.join('; '), fix: 'Edit the first point: open on the stake ("Aapka ... kal se band?"), keep your face or the moving hook card in frame one, and the short promise line on screen.' }
    : { id: 'hook.first_frame', group: 'Hook', label: LABEL, status: 'pass', detail: `Frame one: ${face ? 'your face' : 'the moving hook card'} with "${line}" on screen, and the first words are not a greeting.`, fix: null };
}
