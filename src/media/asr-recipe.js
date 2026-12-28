// How the offline model is asked for Hindi and Hinglish (asr-faster-whisper.js). Measured on 28 Dec 2026 on 205 s of real speech
// checked by hand (154 words): asked plainly 56 words were wrong and 14 s were lost; asked like this 19 were wrong and nothing was lost.
// Why speech was lost: one window may write only 224 pieces, and a Hindi word in Hindi letters needs about five. In Roman letters it
// needs half of that, so the whole window fits. Pure: 10 ms sound levels (src/edit/levels.js) and words in, windows and words out.

/** Read by the model before every window: how such speech is written. Names may be added behind it (the model reads at most 223 pieces, this is 81). */
export const HINT = 'Doston, kal maine ek form submit kiya tha, lekin website pe error aa raha tha. To maine support ko email kiya, aur unhone bola ki system mein koi problem hai. Kya aapko pata hai ye kyun hota hai? Nahi? To main abhi check karke batata hoon, please wait karo.'; // hinglish-ok: only the speech model reads it

/**
 * The hint for large-v3 on Kaggle (src/cloud/asr-kaggle.js), which hears best in Hindi letters with the English words in Latin ones, and
 * the names people say in such videos. Measured there on the same day, 190 words: 58 wrong without it, 21 with it and the windows below.
 * Never the title or a sentence of the video: with his title in it, the first sentence he said was gone.
 */
export const KAGGLE_HINT = 'दोस्तो, कल मैंने एक form submit किया था, लेकिन website पे error आ रहा था. क्या आपको पता है ये क्यों होता है? नहीं? तो मैं अभी check करके बताता हूँ. AI, ChatGPT, OpenAI, Claude, Anthropic, Gemini, Google, Microsoft, Copilot, Perplexity, WhatsApp, Instagram, YouTube.'; // hinglish-ok: only the speech model reads it

/** What goes with the request: Roman letters only, the hint, and two tries for a bad window instead of six. */
export const HINDI = Object.freeze({ latin: true, hotwords: HINT, temperature: Object.freeze([0, 0.4]) });

const FRAME = 0.05; // seconds: the levels are read in steps of 50 ms
const LONGEST = 28;
const LEAST = 10;
const PAUSE_FRAMES = 5;
const VOICE_SECONDS = 0.4;
// His voice is louder than this (dB); a softly recorded take is measured against its own loudest sounds, a silent room never counts.
const VOICE_DB = -32;
const SOFTEST_DB = -50;
const UNDER_LOUDEST = 15;
const r2 = (x) => Math.round(x * 100) / 100;

/** The 10 ms levels as one level (dB) per 50 ms. */
function frames(levels) {
  return Array.from({ length: Math.floor(levels.length / 5) }, (_, i) => {
    let power = 0;
    for (let k = i * 5; k < i * 5 + 5; k += 1) power += 10 ** (levels[k] / 10);
    return 10 * Math.log10(power / 5 + 1e-18);
  });
}

/** The level (dB) above which this take's sound is his voice; `step`: the seconds of one level. */
export function voiceLevel(levels, step) {
  const loudest = [...levels].sort((a, b) => b - a)[Math.round(VOICE_SECONDS / step) - 1] ?? VOICE_DB;
  return Math.max(SOFTEST_DB, Math.min(VOICE_DB, loudest - UNDER_LOUDEST));
}

/** The level that this share of the frames stays under. */
function levelAt(sorted, share) {
  const at = share * (sorted.length - 1);
  const [low, high] = [sorted[Math.floor(at)], sorted[Math.ceil(at)]];
  return low + (high - low) * (at - Math.floor(at));
}

/** His pauses of a quarter of a second or more: [{ from, to }] seconds. */
function pausesIn(db) {
  const sorted = [...db].sort((a, b) => a - b);
  // A little above the room's own sound (the quietest fifth), but well under his voice: a take without pauses has none.
  const limit = Math.max(-45, Math.min(levelAt(sorted, 0.2) + 6, levelAt(sorted, 0.8) - 12));
  const out = [];
  let start = -1;
  for (let i = 0; i <= db.length; i += 1) {
    const quiet = i < db.length && db[i] < limit;
    if (quiet && start < 0) start = i;
    if (quiet || start < 0) continue;
    if (i - start >= PAUSE_FRAMES) out.push({ from: start * FRAME, to: i * FRAME });
    start = -1;
  }
  return out;
}

/**
 * The windows the model hears: [[from, to], ...] seconds, each at most 28 s, ending in the middle of the longest pause between 10 and
 * 28 s after its start (28 s when there is none). One with less than 0.4 s of voice is left out: in silence the model writes its hint.
 */
export function hearingWindows(levels, { longest = LONGEST, least = LEAST } = {}) {
  const db = frames(levels);
  if (!db.length) return [];
  const pauses = pausesIn(db);
  const total = levels.length / 100;
  const spans = [];
  let at = 0;
  while (total - at > longest) {
    const [first, last] = [at + least, at + longest];
    const near = pauses.map((p) => ({ from: Math.max(p.from, first), to: Math.min(p.to, last) })).filter((p) => p.to > p.from);
    const best = near.reduce((a, b) => (a && a.to - a.from >= b.to - b.from ? a : b), null);
    const cut = best ? (best.from + best.to) / 2 : last;
    spans.push([at, cut]);
    at = cut;
  }
  spans.push([at, total]);
  const limit = voiceLevel(db, FRAME);
  const voice = (from, to) => db.slice(Math.floor(from / FRAME), Math.floor(to / FRAME)).filter((x) => x > limit).length * FRAME;
  return spans.filter(([from, to]) => voice(from, to) >= VOICE_SECONDS - 1e-9).map(([from, to]) => [r2(from), r2(to)]);
}

const plain = (word) => word.toLowerCase().replace(/[^a-z0-9]/g, '');
const ECHO_WORDS = 4;
const SURE_WORDS = 8; // nobody says this much of the hint by chance
const [CIRCLE_WORDS, CIRCLE_KINDS] = [12, 5]; // nobody says twelve words in a row with only five different ones among them

/** How many words from `i` on stand in the same order in the hint. */
function runFrom(said, i, hint) {
  let longest = 0;
  for (let j = 0; j < hint.length; j += 1) {
    let n = 0;
    while (i + n < said.length && j + n < hint.length && said[i + n] && said[i + n] === hint[j + n]) n += 1;
    longest = Math.max(longest, n);
  }
  return longest;
}

/** How many words from `i` on go round in a circle: the same few words again and again; 0 when they do not. His last word before it stays: it does not come again, nor is it the hint's. */
function circleFrom(said, i, hint) {
  const kinds = new Set(said.slice(i, i + CIRCLE_WORDS));
  if (said.length - i < CIRCLE_WORDS || kinds.size > CIRCLE_KINDS) return 0;
  if (!said.slice(i + 1, i + CIRCLE_WORDS).includes(said[i]) && !hint.includes(said[i])) return 0;
  const end = said.findIndex((word, k) => k >= i && !kinds.has(word));
  return (end < 0 ? said.length : end) - i;
}

/**
 * The words without the hint coming back as text: eight or more of its words in a row, or four to seven where nobody speaks. ("Kya
 * aapko pata hai" is something he may say himself: with his voice under it, it stays.) Nor what the model wrote going in a circle:
 * the speech under it is then without words, so it is heard again (src/content/takes-again.js).
 */
export function withoutEcho(words, levels, hint = HINT) {
  const [said, read] = [words.map((w) => plain(w.text)), hint.split(/\s+/).map(plain)];
  const limit = voiceLevel(levels, 0.01);
  const voice = (from, to) => levels.slice(Math.max(0, Math.floor(from * 100)), Math.ceil(to * 100)).filter((x) => x > limit).length;
  const kept = [];
  for (let i = 0; i < words.length;) {
    const n = runFrom(said, i, read);
    const echo = n >= SURE_WORDS || (n >= ECHO_WORDS && voice(words[i].start, words[i + n - 1].end) < n * 5);
    const skip = Math.max(echo ? n : 0, circleFrom(said, i, read));
    if (!skip) kept.push(words[i]);
    i += skip || 1;
  }
  return kept;
}
