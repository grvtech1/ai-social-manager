// The made-up tap talk (short-version-fixture.js) as the Edit screen reads it: with a good answer of the free AI, with one that fails the
// app's checks, with none, and of a recording that is longer than the app may post.
import { defaultSettings } from './helpers.js';
import { makeFirstEdit } from '../src/content/first-edit-make.js';
import { placeholderPackage } from '../src/content/recording-package.js';
import { validatePackage } from '../src/content/package-schema.js';
import { withDelivery } from '../src/content/delivery.js';
import { DRIP, DRIP_ANSWER, needing } from './short-version-fixture.js';

export const RATE = Object.freeze({ seconds: 28, pause: 1, speed: 1 });
export function dripPackage({ answer = DRIP_ANSWER, rate = RATE, takes = DRIP } = {}) {
  const { next } = makeFirstEdit({ pkg: placeholderPackage({ title: 'The tap', language: 'hinglish', settings: defaultSettings() }), takes, answer, rate });
  const checked = validatePackage(withDelivery(next));
  if (!checked.ok) throw new Error(JSON.stringify(checked.issues.slice(0, 5)));
  return checked.value;
}
/** One long take, by rules, of which nothing is cut or asked (from the third sentence of the talk to the fifth). */
export const ONE_TAKE = Object.freeze([{ ...DRIP[0], words: DRIP[0].words.slice(14, 40) }]);
/** An answer whose short version is only the sentence that hangs on the one before it: it fails the checks. */
export const BAD_ANSWER = Object.freeze(needing(9));
