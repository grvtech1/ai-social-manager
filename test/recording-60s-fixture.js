// A 60 s Hinglish recording as the transcription gives it back (romanised words with their times): 14 sentences, about
// 150 words, one false start said again ("Isse aap apne notes se seedha" ... then the whole sentence), one sentence with
// no full stop (it ends on a pause), a decimal ("4.5") and commas inside sentences. Times are made, not measured: every
// word 0.28 s long, 0.08 s between words, the pause after each sentence as listed. Frozen: tests never change it.

const SAID = Object.freeze([
  ['Hi dosto, aaj main aapko ek kamaal ka AI tool dikhane wala hoon.', 0.6],
  ['Ye tool bilkul free hai aur iska naam hai Gemini 4.5 Flash.', 0.6],
  ['Isse aap apne notes se seedha', 1.0], // a false start: said again in full next
  ['Isse aap apne notes se seedha ek chhota video bana sakte ho.', 0.6],
  ['Pehle step mein bas apna document upload karo', 1.0], // no full stop: the pause ends it
  ['phir likho ki aapko kis type ka video chahiye.', 0.6],
  ['Sabse achhi baat ye hai ki ye Hindi aur English dono samajhta hai!', 0.6],
  ['Kya aapne ye try kiya hai?', 0.9],
  ['Maine kal raat isse teen videos banaye aur result sach mein accha tha.', 0.6],
  ['Lekin dhyan rakhna, free plan mein ek din ki limit hoti hai.', 0.6],
  ['Agar limit khatam ho jaye toh kal phir se try karo.', 1.2],
  ['Aur haan, apna kaam hamesha khud check karna, AI galti bhi kar sakta hai.', 0.6],
  ['Comment mein batao aap is tool se kya banaoge.', 0.6],
  ['Aise hi useful AI tips ke liye follow karna mat bhoolna.', 0.4],
]);

export const WORD_SECONDS = 0.28;
export const WORD_GAP = 0.08;
const r3 = (x) => Math.round(x * 1000) / 1000;

/** The words, in order: [{ text, start, end }] (frozen). */
export const FIXTURE_WORDS = Object.freeze((() => {
  const out = [];
  let t = 0.5;
  for (const [sentence, pause] of SAID) {
    const words = sentence.split(' ');
    words.forEach((text, k) => {
      out.push(Object.freeze({ text, start: r3(t), end: r3(t + WORD_SECONDS) }));
      t += WORD_SECONDS + (k === words.length - 1 ? pause : WORD_GAP);
    });
  }
  return out;
})());

/** How many sentences were said (the false start counts as one). */
export const SAID_SENTENCES = SAID.length;
/** Index of the false start among the sentences said. */
export const FALSE_START = 2;
