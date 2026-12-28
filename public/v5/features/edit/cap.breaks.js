// Where a caption ends and the next one begins: a piece of a sentence that a person would say in one breath. The one rule for the finished video
// (src/media/captions.js), the player of the Edit screen (cap.cues.js), the sample still and the subtitle files. It looks at the whole text at once and takes
// the breaks that cost least, instead of filling captions from the left. Pure; how wide a text is comes in from outside.

/** The words of patterns: they are matched, never shown. */
const set = (...lists) => new Set(lists.flatMap((list) => list.source.split('|')));

// The words were counted in the scripts and ideas of this repository. A word may stand in more than one list ("ki", English "in").
/** Lean on the word before them: no caption starts with one inside a sentence. */
const BACK = set(
  /ko|ka|ki|ke|ne|se|mein|me|pe|par|tak|hi|bhi|na|liye|wala|wale|wali|hai|hain|hoon|tha|thi|hoga|hogi|honge|hua|hui|hue|hota|hoti|hote|raha|rahe|rahi|gaya|gaye|gayi/, // hinglish-ok: matched, never shown
  /sakta|sakte|sakti|chahiye|chuka|chuke|chuki/, // hinglish-ok: matched, never shown
  /को|का|की|के|ने|से|में|पे|पर|तक|ही|भी|ना|न|लिए|वाला|वाले|वाली|है|हैं|हूँ|था|थी|थे|होगा|होगी|होंगे|हुआ|हुई|हुए|होता|होती|होते|रहा|रहे|रही|गया|गए|गई|सकता|सकते|सकती|चाहिए|चुका|चुके|चुकी/,
  /of|to|in|on|at|for/,
);
/** Verbs that finish the word before them ("submit kar", "daal diya"); after "ko", "mein" or a comma they are verbs of their own ("website pe | jaata hai"). */
const HELPS = set(
  /ho|kar|karo|karna|karne|karni|karta|karte|karti|kiya|kiye|karke|karega|karenge|karunga|kare|karein|diya|diye|di|do|deta|dete|deti|dena|dega|denge|doge/, // hinglish-ok: matched, never shown
  /liya|leta|lete|leti|lena|lega|lo|jaata|jaate|jaati|jaye|jayega|jayenge/, // hinglish-ok: matched, never shown
  /हो|कर|करो|करना|करने|करनी|करता|करते|करती|किया|किए|करके|करेगा|करेंगे|करें|दिया|दिए|दी|दो|देता|देते|देती|देना|देगा|देंगे|दोगे|लिया|लेता|लेते|लेती|लेना|लो|जाता|जाते|जाती/,
);
/** Words after which a phrase is complete: a break there is a good one. */
const CLOSES = set(
  /ko|ne|se|mein|me|pe|par|tak|hai|hain|tha|thi|usko|isko|unko|usne|isne|unhone|usse|isse|usmein|ismein|hamein|mujhe|tumhe|aapko/, // hinglish-ok: matched, never shown
  /को|ने|से|में|पे|पर|तक|है|हैं|था|थी|थे|उसको|इसको|उनको|उसने|इसने|उन्होंने|उससे|इससे|उसमें|इसमें|हमें|मुझे|तुम्हें|आपको/,
);
const BACK_A_LITTLE = set(/from|by|with|into|than|them|me|us/);
/** Lean on the word after them: no caption ends with one inside a sentence. */
const ON = set(
  /aur|ya|lekin|magar|but|to|toh|ki|jab|agar|kyunki|taaki|jo|jis|jise|ek|ye|yeh|wo|woh|vo|us|is|in|un|har|koi|kisi|kuch|bina|phir/, // hinglish-ok: matched, never shown
  /apna|apne|apni|mera|mere|meri|tera|tere|teri|tumhara|tumhare|tumhari|aapka|aapke|aapki|hamara|hamare|hamari|uska|uske|uski|iska|iske|iski|unka|unke|unki|inka|inke|inki|jiska|jiske|jiski/, // hinglish-ok: matched, never shown
  /और|या|लेकिन|मगर|तो|कि|जब|अगर|क्योंकि|ताकि|जो|जिस|एक|ये|यह|वो|वह|उस|इस|इन|उन|हर|कोई|किसी|कुछ|बिना|फिर|अपना|अपने|अपनी|मेरा|मेरे|मेरी|तुम्हारा|तुम्हारे|तुम्हारी/,
  /आपका|आपके|आपकी|हमारा|हमारे|उसका|उसके|उसकी|इसका|इसके|इसकी|उनका|उनके|उनकी/,
  /the|a|an|my|your|his|her|its|our|their|this|that|these|those|every|each|any|no|and|or|if|because|of|to|in|on|at|for|from|by|with|into|than|as/,
  /about|after|before|between|during|over|through|under|until|without/,
);
const NOT = set(/nahi|nahin|mat|नहीं|मत|not|don't|doesn't|didn't|isn't|can't|won't/); // hinglish-ok: matched, never shown
const ON_A_LITTLE = set(
  /main|hum|tum|aap|sirf|lagbhag|sabhi|bahut|sabse|itna|itne|itni|aisa|aise|aisi|kitna|kitne|kitni|kaun-sa|pehla|pehli|doosra|doosri|agla|agle|agli|naya|naye|nayi|bada|bade|badi|chhota|chhote|chhoti/, // hinglish-ok: matched, never shown
  /lamba|lambe|lambi|asli|sahi|galat|khatarnaak/, // hinglish-ok: matched, never shown
  /मैं|हम|तुम|आप|सिर्फ़|सिर्फ|लगभग|सभी|बहुत|सबसे|नया|नए|नई/,
  /i|you|we|they|it|he|she|is|are|was|were|can|could|will|would|should|must|may|might|do|does|did|when|while|what|which|who|how|where|so|very|more|most|one/,
  /new|old|big|small|long|short|next|last|first|same|other|own|real|free|good|best|whole|single|exact|clear|specific|important/,
);
/** Open a new thought: a break before one is a good one. */
const OPENS = set(/aur|ya|lekin|magar|but|toh|jo|jab|agar|kyunki|taaki|phir|और|या|लेकिन|मगर|तो|जो|जब|अगर|क्योंकि|ताकि|फिर|and|or|because|when|while|which|who|so/); // hinglish-ok: matched, never shown
const OF = set(/ka|ke|ki|का|के|की/); // hinglish-ok: matched, never shown
/** "ke baad", "ki taraf", "uske paas": two words that are one. */
const AFTER_OF = set(
  /baad|liye|saath|andar|paas|bina|baare|beech|upar|neeche|saamne|hisaab|mutabiq|time|samay|bahar|aage|peeche|taraf|wajah|zariye|alawa|jaisa|jaise|jaisi/, // hinglish-ok: matched, never shown
  /बाद|लिए|साथ|अंदर|पास|बिना|बारे|बीच|ऊपर|नीचे|सामने|हिसाब|समय|बाहर|आगे|पीछे|तरफ|वजह|ज़रिए/,
);
const COUNT = set(
  /do|teen|char|chaar|paanch|chhe|saat|aath|nau|das|bees|pachaas|sau|hazaar|lakh|crore|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million|billion/, // hinglish-ok: matched, never shown
  /दो|तीन|चार|पाँच|छह|सात|आठ|नौ|दस|सौ|हज़ार|लाख|करोड़/,
);

/** The end of a sentence, by its mark. */
export const ENDS = /[.!?…।॥]["'’”)\]]*$/;
const COMMA = /[,;:–—]["'’”)\]]*$/;
const SHORTENED = /^\(?(?:rs|dr|mr|mrs|ms|vs|no|st|approx|a\.m|p\.m|e\.g|i\.e)\.$/i;

export const LIT = 0.12; // seconds each word stays lit at least
const PAUSE = 0.2; // of a pause only this much counts: the same break whether the video keeps a pause or makes it shorter
export const FLASH = 0.5; // seconds: a sentence that is over sooner may stand with its neighbour
const SHORT = 0.8; // seconds a caption stands at least, when it can
const [MOST, LONG] = [5, 2.2]; // words and seconds a caption has at most, when it can

// What a caption and a break cost. Only the order matters: a number torn in two is the worst, then a caption nobody can read, then a torn number and a word
// that leans on the other side of the break, then a second line.
const COST = Object.freeze({ caption: 2, inside: 4, comma: 2.5, tornComma: 6, alone: 7, more: 0.4, tooMany: 3, twoLines: 4, inPhrase: 3, afterOf: 5, leans: 12, helps: 9, little: 5, torn: 16, uneven: 14, number: 60 });

const bare = (text) => String(text).toLowerCase().replace(/^[^\p{L}\p{N}₹$€]+|[^\p{L}\p{M}\p{N}%]+$/gu, '').replace('’', "'");
const textOf = (words) => words.map((w) => w.text).join(' ');
const isCapital = (text) => /^["'(]*\p{Lu}/u.test(text);
const isNumber = (text) => /\p{N}/u.test(text) || COUNT.has(bare(text));

/** Whether a sentence ends with word i. Not in "4. 5", after "Rs." or the number of a list ("1. Open it"); `ends`: the sentence ends there, whatever its marks. */
export function endsSentence(words, i) {
  const { text, ends } = words[i];
  if (ends || i === words.length - 1) return true;
  if (!ENDS.test(text) || SHORTENED.test(text)) return false;
  return !(/^\d+\.$/.test(text) && (/^\d/.test(words[i + 1].text) || i === 0 || endsSentence(words, i - 1)));
}

/** "the" after "kar rahe" is the Hindi verb, before a noun the English word. */
const isVerb = (word, before) => word === 'the' && /[htyu]e$/.test(before);

/** How strongly word i leans on the next one. */
function leansOn(words, i) {
  const a = bare(words[i].text);
  if (COMMA.test(words[i].text) || isVerb(a, bare(words[i - 1]?.text ?? ''))) return 0;
  return NOT.has(a) ? COST.torn : ON.has(a) ? COST.leans : ON_A_LITTLE.has(a) ? COST.little : 0;
}

/** What it costs to break after word i, inside a sentence. */
function breakCost(words, i) {
  const [text, next] = [words[i].text, words[i + 1].text];
  if (/^\d+[.,]?$/.test(text) && /^[.,]?\d/.test(next) && (/[.,]$/.test(text) || /^[.,]/.test(next))) return COST.number; // "4 .5"
  if (COMMA.test(text)) return 0;
  const [a, b] = [bare(text), bare(next)];
  const opens = i === 0 || endsSentence(words, i - 1);
  const name = isCapital(text) && (isCapital(next) || /^\p{N}/u.test(next)) && !(opens && (ON.has(a) || ON_A_LITTLE.has(a) || BACK.has(a)));
  const back = BACK.has(b) || isVerb(b, a) || (NOT.has(b) && (ENDS.test(next) || COMMA.test(next))); // a no that ends the sentence stays with its verb
  const leans = [
    back && COST.leans,
    HELPS.has(b) && !CLOSES.has(a) && COST.helps,
    BACK_A_LITTLE.has(b) && COST.little,
    leansOn(words, i),
    ((isNumber(text) && !back) || name || a === b || (/k[aei]$|[काकेकी]$/.test(a) && AFTER_OF.has(b))) && COST.torn,
  ].reduce((sum, cost) => sum + (cost || 0), 0);
  if (leans) return COST.inPhrase + leans;
  if (OPENS.has(b) || CLOSES.has(a)) return 0;
  return OF.has(a) ? COST.afterOf : COST.inPhrase;
}

/** Nothing but small words that lean on others: all that is left of a sentence he cut ("to."). */
export const onlyLeans = (texts) => texts.every((text) => ON.has(bare(text)) || BACK.has(bare(text)));

/** A word that names nothing by itself: it leans on another one, or finishes one. */
export const isSmall = (text) => [BACK, HELPS, BACK_A_LITTLE, ON, NOT, ON_A_LITTLE].some((list) => list.has(bare(text)));

/**
 * What the rule asks again and again about the words, worked out once. told: seconds told before each word (and after the last), a pause counted as PAUSE at most.
 * wide(i, j): how wide words i to j - 1 are; letters stand one after the other, so the widths of the words add up (less a hair, for sums of fractions).
 */
function study(words, width) {
  const gaps = words.slice(0, -1); // a break can stand after each of these
  const space = width(' ');
  const edges = [0];
  const told = [0];
  words.forEach((w, i) => {
    edges.push(edges[i] + width(w.text) + space);
    told.push(told[i] + w.end - w.start + Math.min(PAUSE, Math.max(0, (words[i + 1]?.start ?? w.end) - w.end)));
  });
  const ends = words.map((_, i) => endsSentence(words, i));
  const breaks = gaps.map((_, i) => (ends[i] ? 0 : breakCost(words, i)));
  return {
    told, ends, breaks,
    commas: words.map((w) => COMMA.test(w.text)),
    lineBreaks: gaps.map((_, i) => (ends[i] ? 0 : breaks[i] + leansOn(words, i))),
    wide: (i, j) => edges[j] - edges[i] - space - 1e-6,
    flash: (i) => told[ends.indexOf(true, i) + 1] - told[i ? ends.lastIndexOf(true, i - 1) + 1 : 0] < FLASH, // the sentence of word i is over in a flash
  };
}

/** Every way to put words i to j - 1 on `count` lines that are no wider than the room (a word alone may be): [[the word each line ends before, ...], ...]. */
function layouts(known, i, j, count, room) {
  const fits = (to) => to === i + 1 || known.wide(i, to) <= room;
  if (count === 1) return fits(j) ? [[j]] : [];
  const out = [];
  for (let to = i + 1; to < j && fits(to); to += 1) out.push(...layouts(known, to, j, count - 1, room).map((rest) => [to, ...rest]));
  return out;
}

/** The best way to put words i to j - 1 on lines, no more of them than they need: { lines, cost }, lines as in layouts. More than `most`: as they fill up. */
function laidOut(known, i, j, room, most = Infinity) {
  const filled = [];
  for (let to = i + 1, from = i; to <= j; to += 1) if (to === j || known.wide(from, to + 1) > room) { filled.push(to); from = to; }
  if (filled.length === 1 || filled.length > most) return { lines: filled, cost: 0 };
  const costOf = (lines) => {
    const sizes = lines.map((to, n) => known.wide(n ? lines[n - 1] : i, to));
    return ((Math.max(...sizes) - Math.min(...sizes)) / room) * COST.uneven + lines.slice(0, -1).reduce((sum, to) => sum + known.lineBreaks[to - 1], 0);
  };
  return layouts(known, i, j, filled.length, room).map((lines) => ({ lines, cost: costOf(lines) })).reduce((a, b) => (b.cost < a.cost - 1e-6 ? b : a));
}

/** The words of a caption on its lines: as even as they go, and no line ends on a word that leans on the next. width(text) and room in the same unit. */
export function evenLines(words, { width, room, lines }) {
  if (!words.length) return [];
  return laidOut(study(words, width), 0, words.length, room, lines).lines.map((to, n, all) => words.slice(n ? all[n - 1] : 0, to));
}

/** What a caption of words i to j - 1 costs by itself; Infinity when it may not be. Time grows without a step, so that two clocks that differ by a hair give the same breaks. */
function captionCost(known, i, j, { room, oneLine, lines, most, wish, longest }) {
  const { ends, commas, told } = known;
  const many = j - i;
  const layout = laidOut(known, i, j, room, lines);
  if (many > 1 && layout.lines.length > lines) return Infinity;
  const fresh = i === 0 || ends[i - 1] || commas[i - 1];
  let inside = 0;
  for (let n = i; n < j - 1; n += 1) {
    if (ends[n]) inside += known.flash(n) || known.flash(n + 1) ? COST.inside : Infinity;
    else if (commas[n]) inside += fresh ? COST.comma : COST.tornComma;
  }
  const whole = (i === 0 || ends[i - 1]) && ends[j - 1];
  const seconds = told[j] - told[i];
  return COST.caption + inside + (many === 1 && !whole ? COST.alone : 0) + (known.wide(i, j) <= oneLine ? 0 : COST.twoLines + layout.cost / 4)
    + Math.max(0, many - most) * COST.tooMany + Math.max(0, Math.min(many, most) - wish) * COST.more
    + Math.max(0, SHORT + 0.05 - seconds) * 110 + Math.min(9, Math.max(0, seconds - longest) * 7);
}

/**
 * Words ([{ text, start, end, ends? }], seconds) -> the captions, each a run of the same words. width(text), room: how wide a line may be; oneLine: up to this width a
 * caption is kept on one line; lines: how many it may have; maxWords: his "Words in one caption, about": above 5 it lets captions grow, below that it only leans to short ones.
 */
export function breakWords(words, { width, room, oneLine = room, lines = 2, maxWords = 2, longest = LONG }) {
  const known = study(words, width);
  const limits = { room, oneLine, lines, longest, most: Math.max(MOST, maxWords), wish: maxWords };
  const best = [{ cost: 0, from: 0 }];
  for (let j = 1; j <= words.length; j += 1) {
    const after = known.breaks[j - 1] ?? 0;
    best[j] = { cost: Infinity, from: j - 1 };
    for (let i = j - 1; i >= 0 && j - i <= limits.most * 2; i -= 1) {
      const own = captionCost(known, i, j, limits);
      if (own === Infinity) break; // nor any longer one
      const cost = best[i].cost + own + after;
      if (cost < best[j].cost - 1e-6) best[j] = { cost, from: i };
    }
  }
  const out = [];
  for (let j = words.length; j > 0; j = best[j].from) out.unshift(words.slice(best[j].from, j));
  return out;
}

/** The same words, none lit shorter than LIT (or an equal share where there is no room for that) and none before the one before it has ended. A word that has room keeps its time. */
export function litTimes(words) {
  const to = words.at(-1)?.end;
  const least = Math.min(LIT, (to - words[0]?.start) / words.length);
  const starts = words.reduce((out, w, i) => [...out, Math.min(Math.max(w.start, i ? out[i - 1] + least : w.start), to - (words.length - i) * least)], []);
  return words.map((w, i) => {
    const end = Math.max(starts[i], Math.min(w.end, starts[i + 1] ?? to));
    return starts[i] === w.start && end === w.end ? w : { ...w, start: starts[i], end };
  });
}
