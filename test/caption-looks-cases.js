// The made-up captions on which the five older looks are held to the letter (caption-looks-old.test.js): what buildAss writes into the
// video and what the player draws, for every older look in the places a caption can stand. Not a test file.
import { buildAss } from '../src/media/captions.js';
import { defaultSettings } from '../src/core/settings.js';
import { captionStyle } from '../public/v5/features/edit/cap.model.js';
import { captionSpot, captionSvg, roughWidth } from '../public/v5/features/edit/cap.sample.js';

export const OLD_STYLES = Object.freeze(['colour', 'underline', 'highlighter', 'box', 'none']);

const timed = (text, start, each) => ({
  start, end: start + text.split(' ').length * each, text,
  wordTimes: text.split(' ').map((_, i) => ({ start: start + i * each, end: start + (i + 1) * each })),
});
const PLAIN = [timed('AI ne police', 0.2, 0.4), timed('₹500 ka fine', 1.4, 0.4), { start: 2.6, end: 4.2, text: 'Theek hai' }, timed('paise wapas kaise milenge dekho abhi', 4.2, 0.3), timed('Ruko', 6, 0.5)];
const under = (cues, more) => cues.map((c) => ({ ...c, ...more }));

/** name -> { cues, captions (over the defaults), frame } */
export const PLACES = Object.freeze({
  usual: { cues: PLAIN },
  face: { cues: under(PLAIN, { faceTop: 420, faceBottom: 1330 }) },
  seam: { cues: under(PLAIN, { marginV: 900 }) },
  moved: { cues: PLAIN, captions: { position: { x: 0.4, y: 0.6, scale: 1.2 } } },
  big: { cues: PLAIN, captions: { fontSize: 91, maxLines: 2 } },
  devanagari: { cues: [timed('नमस्ते दोस्तो आज', 0, 0.4), timed('क्या हुआ', 1.2, 0.4)] },
  unlit: { cues: PLAIN, captions: { highlightWord: false, popScale: false, keyTerms: false } },
});
const FRAME = Object.freeze({ w: 858, captionBottom: 1450 });
const KEYS = new Set(['police', '500', 'paise']);
const PACKAGE = Object.freeze({ scenes: [{ narration: 'AI ne police ko ₹500', beats: [{ word: 'police' }] }] });

function settingsOf(style, captions = {}) {
  const s = defaultSettings();
  return { ...s, production: { ...s.production, captions: { ...s.production.captions, highlightStyle: style, ...captions } } };
}

/** Every file the video would be burned with, one after the other. */
export const assOf = (style) => Object.entries(PLACES).map(([name, at]) => `== ${name}\n${buildAss(at.cues, { settings: settingsOf(style, at.captions), frame: FRAME, keyTerms: KEYS }).ass}`).join('');

/** Every picture the player would draw of them, one caption with each word said. */
export const svgOf = (style) => Object.entries(PLACES).map(([name, at]) => {
  const settings = settingsOf(style, at.captions);
  const look = captionStyle(PACKAGE, settings);
  const face = name === 'face' ? { safeBottom: 470, faceTop: 420, faceBottom: 1330 } : null;
  const spot = captionSpot(PACKAGE, settings, face);
  return at.cues.map((c) => {
    const words = c.text.split(' ').map((text) => ({ text }));
    return words.map((_, on) => `== ${name} ${on}\n${String(captionSvg({ words, on, look, spot, marginV: c.marginV, measure: roughWidth }))}\n`).join('');
  }).join('');
}).join('');
