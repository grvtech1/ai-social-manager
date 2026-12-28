// A made-up Hinglish talk in Latin letters, in two takes, about a tap that drips: retellings, two endings, fillers, facts said once and a
// sentence that hangs on the one before it. Nothing here is anybody's words.
import { take } from './first-edit-helpers.js';

const again = (n) => ({ use: false, reason: 'repeat', sameAs: n - 1 });
const aside = { use: false, reason: 'aside', sameAs: null };
const used = { use: true, reason: null, sameAs: null };
// [sentence, what the free AI says of it, whether the short version needs it]; a number is the place (from 1) of the sentence it repeats
const TALK = {
  a: [
    ['Ek tapakta nal saal mein 9000 litre paani kha jaata hai', used, true], // 1
    ['haan theek hai', aside, false],
    ['Mere kitchen ka nal poori garmi mein tapakta raha', used, false],
    ['Pados wale uncle ne bhi yahi bola tha', used, false], // 4
    ['Phir maine ek balti neeche rakhi aur ghante gine', used, true],
    ['Subah tak balti 12 litre bhar chuki thi', used, true],
    ['Raat bhar mein balti 12 litre bhar gayi thi', again(6), false], // 7
    ['Plumber ne 800 rupaye maange the', used, true],
    ['kyunki usne poora nal badalne ko bola', used, true], // 9: hangs on 8
    ['Asli kharabi ek chhote rubber washer mein thi', used, true],
  ],
  b: [
    ['Washer hardware shop par 10 rupaye ka milta hai', used, true], // 11
    ['Shop wala Sunday ko band rehta hai', used, false],
    ['Pehle neeche wala valve band karo', used, true],
    ['Phir nal kholo aur washer badal do', used, true],
    ['Purana washer kaala aur sakht ho jaata hai', used, false], // 15
    ['Toh apne ghar ka nal aaj check karo', again(17), false],
    ['Apne ghar ka har nal aaj raat ek baar check karo', used, true], // 17
    ['chalo thank you', aside, false],
  ],
};
export const DRIP = Object.freeze(Object.entries(TALK).map(([id, rows]) => take(id, rows.map(([text]) => text))));
const rows = Object.values(TALK).flat();
export const DRIP_ANSWER = Object.freeze(rows.map(([, said, short]) => ({ ...said, short })));
/** The same answer with other sentences in its short version (places from 1). */
export const needing = (...places) => DRIP_ANSWER.map((a, i) => ({ ...a, short: places.includes(i + 1) }));
