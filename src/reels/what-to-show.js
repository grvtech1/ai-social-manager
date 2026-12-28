// What one script line has to show in 3D, or null. One ladder: a proven number, a real object the line names, a name the script
// writes as a name, else nothing. Never "the longest word of the line". Pure: no file, no clock; which models are on this PC is
// given by the caller (engine-config.js modelObjects).
//   whatToShow({ narration, number?, objects? }) -> frozen { action: 'gauge' | 'compare' | 'object' | 'word', object, word, why } | null
//     number  = the proven object of a gauge or comparison (object-input.js); objects = the model ids that can be drawn (default: all)
//   titleWord(narration) -> 'UPI' | null
// The object list and its keywords are the engine's (engine/lib/object-pick.mjs, a byte-exact copy): what is too weak to go by is kept here.
import { OBJECT_IDS, pickObject } from './engine/lib/object-pick.mjs';
import { objectWords } from './object-words.js';

export const NOTHING = 'No object or name to show in 3D.'; // not "nothing": a proven number or Repair can still be made
export const TITLE_MAX = 8; // the engine's lint: 1 to 8 letters and no digit (a number on screen needs a source)

const OBJECT_NAMES = Object.freeze({
  classic_laptop: 'Laptop', alarm_clock_01: 'Alarm clock', vintage_video_camera: 'Video camera', filmstrip_projector_8mm: 'Film projector',
  security_camera_01: 'Security camera', lightbulb_led: 'Light bulb', kite_shield: 'Shield', television_02: 'Television', Megaphone_01: 'Megaphone',
  metal_tool_chest: 'Tool chest', seadogs_compass: 'Compass', cardboard_box_01: 'Cardboard box', CashRegister_01: 'Cash register',
  fire_alarm: 'Fire alarm', mousetrap: 'Mousetrap', binder_notebook: 'Binder',
});

// The names of two words, read whole before the single words of the object list: "security camera" is not "security".
const LONG_NAMES = Object.freeze(Object.entries(OBJECT_NAMES).filter(([, name]) => name.includes(' ')).map(([id, name]) => Object.freeze([name.toLowerCase(), id])));

const words = (text) => new Set(text.split(/\s+/).filter(Boolean));

// Words of the object list that are said every day without meaning the thing ("theek hai", "scroll down", "is time", "in order to", "salary package",
// "is video ko save karo", "link pe click karo"). One counts only beside a telling word of the same object; two of them together still name nothing.
const WEAK_WORDS = words(`
  app apps code update upgrade program programs chatgpt
  time minute minutes second seconds hour hours ghanta ghante samay waqt jaldi fast slow speed tez dheere late der wait urgent
  video videos reel reels film record recording youtube
  demo present story project preview screening slide
  track tracked tracking monitor watching logs audit privacy
  creator journey
  idea smart learn seekho samajh sochna tarika hack
  safe
  media channel breaking
  viral notification notifications promotion awaaz
  fix build setup utility utilities workshop sudharo theek
  path raasta rasta guide plan lost north
  package packages deliver ship release order orders
  pay store
  down fail failed failure error errors alarm broken
  link click catch fake cheat
  note doc docs report reports resume paper form records file files
`);
const WEAK_STEMS = Object.freeze(['install', 'updat', 'upgrad']); // the list's "update*", "upgrade*", "install*" also match "installment" and "updated"

export const isWeak = (word) => WEAK_WORDS.has(word) || WEAK_STEMS.some((stem) => word.startsWith(stem));
// Product names that count wherever they stand, also as the first word of a sentence.
const KNOWN_NAMES = words('GOOGLE CLAUDE GEMINI GMAIL CANVA NOTION EXCEL CHROME LINUX DOCKER ANDROID APPLE AMAZON NETFLIX META PAYTM ZOOM SLACK FIGMA GROK SORA COPILOT SIRI ALEXA NVIDIA TESLA REDDIT ZOMATO SWIGGY FLIPKART AIRTEL');
// Ordinary words that a script writes in capitals to stress them, or with a first capital: none of them is a name.
const ORDINARY = words(`
  AI OK PC TV ID CV APP APPS PRO TIP TIPS NEW OLD FREE LIVE NOW NO NOT YES STOP WAIT NEVER ALWAYS ONLY MUST BEST REAL FAKE FAST EASY SAFE
  SAVE SEND SHARE LIKE FOLLOW COMMENT LINK GUIDE LIST CHECK DONE STEP PART POINT NOTE WARNING ALERT BUT AND OR IF THE IS ARE SO YOU YOUR MY
  WE IT THIS THAT WHY HOW WHAT WHEN ALL ONE TWO THREE FIRST LAST NEXT VERY MORE LESS ZERO FULL HERE THERE BONUS SECRET EXTRA FIX PLAN
  SETTINGS SETTING PRIVACY EXPORT SEARCH UPLOAD DOWNLOAD MENU PROFILE CHAT HOME TOOLS TOOL DATA FILE HINDI ENGLISH HINGLISH MONDAY FRIDAY SUNDAY
  KYA KYU KYUN NAHI NAHIN HAI HAIN HO MAT BAS SIRF AB YEH WOH YE WO AAP AAPKO TUM MAIN HUM KAB KAISE KAHAN PEHLE BAAD SAB KUCH EK DO TEEN AUR
  YA LEKIN PAR TOH TO BHI HI SE KA KI KE KO MEIN PE AAJ KAL ABHI PHIR FIR AGAR JAB TAB JO JAISE BILKUL SACH DHYAN RUKO SUNO DEKHO SOCHO
  HAAN AM PM IST SOURCE SOURCES CONTACT FACE HUGGING SUPER EMAIL US
`);

const TOKEN = /[\p{L}\p{M}\p{N}]+(?:[-'’][\p{L}\p{M}\p{N}]+)*/gu;
const LATIN = new RegExp(`^[A-Za-z]{2,${TITLE_MAX}}$`);
const SENTENCE_START = /(^|[.!?:;…।"“‘(\n–—-])[ \t]*$/;

/** How sure it is that this token is a name: 3 written as a product name (iPhone, WhatsApp, Google), 2 in capitals (UPI), 1 a capital inside a sentence, 0 no name. */
function rankOf(word, atStart, shouted) {
  const upper = word.toUpperCase();
  if (!LATIN.test(word) || ORDINARY.has(upper)) return 0;
  if (/[a-z][A-Z]/.test(word) || (/^[A-Z]/.test(word) && KNOWN_NAMES.has(upper))) return 3;
  if (word === upper) return shouted ? 0 : 2;
  return !atStart && /^[A-Z][a-z]{2,}$/.test(word) ? 1 : 0;
}

/** The name of the line that can stand in 3D letters, in capitals, or null: the surest one, the first of equals. */
export function titleWord(narration) {
  if (typeof narration !== 'string') return null;
  const shouted = !/[a-z]/.test(narration); // a whole line in capitals says nothing about which word is a name
  const ranked = [...narration.matchAll(TOKEN)].map((m) => {
    const word = m[0].replace(/['’]s$/, '');
    return { word, rank: rankOf(word, SENTENCE_START.test(narration.slice(0, m.index)), shouted) };
  });
  const best = ranked.reduce((a, b) => (b.rank > (a?.rank ?? 0) ? b : a), null);
  return best ? best.word.toUpperCase() : null;
}

/** The object of the best keyword that is strong enough, among the models that can be drawn; null when there is none. */
function pickStrong(text, skip) {
  const pick = pickObject(text, { exclude: skip });
  if (!pick) return null;
  const strong = pick.matched.filter((w) => !isWeak(w));
  return strong.length ? { id: pick.id, words: strong } : pickStrong(text, [...skip, pick.id]);
}

/** The object the line names: one named in full, else by its keywords; a denied word or an order to open something on a screen names none (object-words.js). */
function objectOf(narration, skip) {
  const { ids, text } = objectWords(narration, LONG_NAMES);
  const id = ids.find((named) => !skip.includes(named));
  return id ? { id, words: [objectName(id)] } : pickStrong(text, skip);
}

/** The object's name inside a sentence or on a button: 'cash register'; '' with none. */
export const objectName = (id) => OBJECT_NAMES[id]?.toLowerCase() ?? '';

/** The one sentence that says what is shown and why. */
export function showSentence({ action, object, word, words: said }) {
  if (action === 'object') return `${OBJECT_NAMES[object]}, because you say: ${said.join(', ')}.`;
  if (action === 'word') return `The word ${word} in 3D letters, because you say it.`;
  return 'The checked number of this line, as its page says it.';
}

const answer = ({ action, object = null, word = null, words: said }) => Object.freeze({ action, object, word, why: showSentence({ action, object, word, words: said }) });

export function whatToShow({ narration, number, objects = OBJECT_IDS } = {}) {
  if (number?.type === 'gauge' || number?.type === 'compare') return answer({ action: number.type });
  if (typeof narration !== 'string' || !narration.trim()) return null;
  const thing = objectOf(narration, OBJECT_IDS.filter((id) => !objects.includes(id)));
  if (thing) return answer({ action: 'object', object: thing.id, words: thing.words });
  const word = titleWord(narration);
  return word ? answer({ action: 'word', word }) : null;
}
