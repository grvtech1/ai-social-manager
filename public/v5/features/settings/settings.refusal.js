// App v5 (UI3 Settings fix round): what the server's refusal of a save says on this screen. A refusal of one setting names it (the older
// screens' own label) and the rule in plain words, and tells the page which field to focus; the checker's own words never reach the screen.
// Pure: no DOM, no network. The two fixed sentences (laptop only, page out of date) are in refusalText (settings.model.js).
import { STRINGS as V2 } from '../../../v2/strings/en.js';
import { settings as W } from '../../strings/en.settings.js';
import { refusalText, defOf } from './settings.model.js';
import { aiWords } from './ai.words.js';
import { systemWords } from './system.words.js';
import { fmt } from '../../strings/en.js';

const T = V2.settingsB;
const SERVER_WORDS = 'Settings are invalid';
const MOST_NAMED = 3;
const own = (obj, key) => Object.hasOwn(obj, key);

const count = (n) => `${n} ${Number(n) === 1 ? 'item' : 'items'}`; // "1 item", "2 items"

// The server checks with zod; each message shape is turned into a plain rule. A shape not known here is never shown as it is.
const RULES = Object.freeze([
  [/expected number to be <=\s*([\d.]+)/i, (m) => `use a number of ${m[1]} or less`],
  [/expected number to be >=\s*([\d.]+)/i, (m) => `use a number of ${m[1]} or more`],
  [/expected string to have >=\s*(\d+) char/i, (m) => `use at least ${m[1]} characters`],
  [/expected string to have <=\s*(\d+) char/i, (m) => `use at most ${m[1]} characters`],
  [/expected array to have >=\s*(\d+) item/i, (m) => `use at least ${count(m[1])}`],
  [/expected array to have <=\s*(\d+) item/i, (m) => `use at most ${count(m[1])}`],
  [/^Invalid option/i, () => 'choose one of the listed options'],
  [/expected int\b/i, () => 'use a whole number'],
  [/expected number\b/i, () => 'use a number'],
  [/expected boolean\b/i, () => 'turn it on or off'],
]);
const GENERIC = 'this value is not accepted';
const CHECKER_WORDS = /^(Too (big|small)|Invalid (input|option|value|string)|Expected |Required)/i;

/** One server rule in plain words (a custom sentence of the server, with no checker words in it, is kept). */
export function ruleText(message) {
  const text = String(message ?? '').trim();
  for (const [pattern, say] of RULES) {
    const found = pattern.exec(text);
    if (found) return say(found);
  }
  return !text || CHECKER_WORDS.test(text) ? GENERIC : text.replace(/[.!?]+$/, '');
}

const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

const labelOf = (path) => (own(T.f, path) ? T.f[path].label : aiWords(path)?.label ?? systemWords(path)?.label ?? null); // the AI and System fields' words are the older screens'

/** The longest part of a path that is a setting this screen has words for ("a.b.list.3" -> "a.b.list"), else null. */
function knownPart(path) {
  const parts = String(path).split('.');
  for (let n = parts.length; n > 0; n -= 1) {
    const part = parts.slice(0, n).join('.');
    if (labelOf(part)) return part;
  }
  return null;
}

function nameOf(path) {
  const known = knownPart(path);
  if (known) return labelOf(known);
  if (!path) return capital(T.page.allSettings);
  const area = String(path).split('.')[0];
  return own(T.page.areas, area) ? T.page.areas[area] : capital(T.page.otherSetting);
}

const fieldOf = (path) => { const known = knownPart(path); return known && defOf(known) ? known : null; };

function fromDetails(details) {
  const seen = new Set();
  const lines = [];
  let focus = null;
  for (const d of details) {
    if (!d || typeof d !== 'object') continue;
    const path = typeof d.path === 'string' ? d.path : '';
    if (seen.has(path)) continue;
    seen.add(path);
    lines.push(`${nameOf(path)}: ${ruleText(d.message)}.`);
    if (focus === null) focus = fieldOf(path);
  }
  if (!lines.length) return null;
  const more = lines.length - MOST_NAMED;
  const shown = lines.slice(0, MOST_NAMED);
  if (more > 0) shown.push(fmt(W.refusal.more, { n: more }));
  return { text: shown.join(' '), path: focus };
}

/**
 * The server's refusal as { text, path }: `text` is for the save bar, `path` is the setting to focus (or null). A refusal of settings with
 * details names each setting and its rule; the server's own sentence wins when it is not the plain "Settings are invalid".
 */
export function refusalOf(err) {
  const plain = { text: refusalText(err), path: null };
  if (err?.code !== 'validation_failed' || !Array.isArray(err.details) || String(err.message ?? '').trim() !== SERVER_WORDS) return plain;
  return fromDetails(err.details) ?? plain;
}
