// The one server list of the 6 looks (v5 DESIGN.md 0b). Keys, labels and tags equal public/v5/features/home/home.model.js LOOKS
// and public/v5/strings/en.js (a test compares them). The database and the API use Home's keys; the Edit screen's insert names
// are mapped onto them by insertLookToLook.
const look = (key, label, tag, mixable = true) => Object.freeze({ key, label, tag, mixable });

export const LOOKS = Object.freeze([
  look('face', 'Your face', 't-face'),
  look('3d', '3D', 't-3d'),
  look('screen', 'Real screen', 't-scr'),
  // The owner's call (8-9 Dec): Paper drawing is a look he picks by hand; the AI never picks it.
  look('riso', 'Paper drawing', 't-riso', false),
  look('clip', 'AI clip', 't-clip'),
  look('text', 'Text card', 't-text'),
]);

export const LOOK_KEYS = Object.freeze(LOOKS.map((l) => l.key));

/** What the AI may plan: only what a scene already shows. Never 'riso' (his rule), never '3d' (no engine path yet). */
export const AI_LOOKS = Object.freeze(['face', 'screen', 'text', 'clip']);

export const isLook = (key) => typeof key === 'string' && LOOK_KEYS.includes(key);

const INSERT_LOOKS = Object.freeze({ text: 'text', '3d': '3d', screen: 'screen', paper: 'riso' });

/** The Edit screen names a look 'paper' where Home says 'riso'; 'none' (no insert) and unknown names are no look (null). */
export const insertLookToLook = (name) => (typeof name === 'string' && Object.hasOwn(INSERT_LOOKS, name) ? INSERT_LOOKS[name] : null);
