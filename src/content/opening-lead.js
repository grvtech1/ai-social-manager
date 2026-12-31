// Pure: how much of the start of a sentence is a greeting ("Namaste doston,") or an announcement ("aaj ki video mein"), in words. Only what is
// sure: a word that can also start a real sentence counts when a pause mark, the next of these, or the end of the sentence follows it.
// The words are read as he said them, in Roman or in Hindi letters.

const ALL = "(?:sab(?:hi)?(?: ?(?:ka|ko)| log)?|doston?|दोस्तों|दोस्तो|आप (?:सब|सभी)(?: का| को)?|सब(?:को| लोग)?|सभी(?: को| का)?)"; // hinglish-ok: words of a greeting
const YOU = '(?:aap(?:ko| sab ko| sabko| logon ko)?|tumhe|tumko|आपको)'; // hinglish-ok: words of an announcement
const TELL = '(?:bataunga|bataungi|batane wala hoon|batane wali hoon|dikhaunga|dikhaungi|batayenge|dikhayenge|dekhenge|sikhenge|baat karenge|बताऊंगा|बताऊंगी|दिखाऊंगा|दिखाऊंगी|देखेंगे)'; // hinglish-ok: words of an announcement
const HI = '(?:hi+|hello|hey|हेलो|हैलो|हाय)'; // hinglish-ok: greetings
const SMALL = '(?:so|toh?|ok(?:ay)?|alright|तो)'; // what he may say before "guys" // hinglish-ok: small words
const GUESTS = 'guys|friends|गाइज़|गाइज|गाइस|फ्रेंड्स'; // hinglish-ok: who is greeted
const end = '(?= |$)';
const words = (list) => new Set(list.normalize('NFC').split(' '));
// After one of these, with no pause between, the greeting word belongs to the sentence: "Doston ke saath ...", "Namaste karna bhi ...".
const GOES_ON = new Set([...words('ke ko ne se ka ki pe par bhi hai wala wale wali jaisa jaise jaisi naam kar karna karne karke karo kehna bolna bolne routine message messages wish walk के को ने से का की पे पर भी है वाला वाले वाली जैसा जैसे जैसी नाम कर करना करने करके कहना बोलना में'), 'mein se']); // hinglish-ok: words that carry a sentence on
const TO = words('to'); // "welcome to Raju Electronics" is not "welcome, toh ..."
const TOH = '(?:toh|to(?! (?:our|my|the|this|all|every|another|you|your|a|an)(?= |$)))'; // the Hindi one; "to all of you" is English // hinglish-ok: small words
const PEOPLE = '(?:(?:bhaiyon?|bhaiyo) (?:aur|or|and) (?:behe?no|behe?non)|saathiyon?|saathiyo|bhai log|भाइयों और (?:बहनों|बहनो)|साथियों|साथियो)'; // hinglish-ok: who is greeted
const rule = (kind, text, more = {}) => ({ kind, is: new RegExp(`^(?:${text})${end}`.normalize('NFC'), 'iu'), ...more });

// sure: it is never the start of anything else. after: only behind another of these. unless: see GOES_ON.
const RULES = [
  rule('greeting', '(?:(?:aap )?sab(?:hi)?(?: ?ko) )?(?:namaste|namaskaa?r|salaam)|assalam[ou]? ?alaikum|नमस्ते|नमस्कार', { sure: true, unless: GOES_ON }), // hinglish-ok: greetings
  rule('greeting', 'good (?:morning|afternoon|evening)', { unless: GOES_ON }), // "Good evening snacks ..."
  rule('greeting', `(?:(?:aap(?: sab(?:hi)?)?|sab(?:hi)?) ?ka )?(?:bahut )?swagat hai(?: aap(?: sab(?:hi)?)? ?ka)?(?: (?:mere|hamare|is) (?:channel|video) (?:par|pe|mein|me))?`, { sure: true }), // hinglish-ok: greetings
  rule('greeting', `(?:आप(?: (?:सब|सभी))? ?का )?(?:बहुत )?स्वागत है(?: आप(?: (?:सब|सभी))? ?का)?(?: (?:मेरे|हमारे|इस) (?:चैनल|वीडियो) (?:पर|पे|में))?`, { sure: true }), // hinglish-ok: greetings
  rule('greeting', `(?:${HI} and )?welcome(?: back)? to (?:my|our|the|this|another) (?:channel|video|page)`, { sure: true }),
  rule('greeting', `(?:${SMALL} )?${HI} (?:${GUESTS})`, { sure: true, unless: GOES_ON }),
  rule('greeting', `(?:${SMALL} )?${HI}|welcome(?: back)?|what'?s up`, { unless: TO }),
  rule('greeting', `(?:${SMALL} )?(?:guys|गाइज़|गाइज|गाइस)|${SMALL} (?:friends|फ्रेंड्स)`), // hinglish-ok: who is greeted
  rule('greeting', 'ram ram|sat sri akal|aadaa?b|vanakkam|radhe radhe|jai jinendra|jai (?:shri|shree|sri) (?:ram|krishna|shyam)|राम राम|आदाब|सत श्री अकाल|राधे राधे|जय श्री (?:राम|कृष्ण)'), // hinglish-ok: greetings
  rule('greeting', `(?:aap (?:sab |log )?)?(?:kaise (?:ho|hain?)|kya haal(?: chaal)?(?: hai| hain)?)(?: aap)?(?: ${ALL})?`), // hinglish-ok: greetings
  rule('greeting', `(?:आप (?:सब |लोग )?)?(?:कैसे (?:हो|हैं)|क्या हाल(?: चाल)?(?: है| हैं)?)(?: आप)?(?: ${ALL})?`), // hinglish-ok: greetings
  rule('greeting', '(?:(?:toh?|arre?|अरे) )?(?:doston?|दोस्तों|दोस्तो)', { sure: true, unless: GOES_ON }), // hinglish-ok: greetings
  rule('greeting', `ji|जी|${PEOPLE}`, { after: true, sure: true, unless: GOES_ON }), // hinglish-ok: "Namaste ji"
  rule('greeting', `${GUESTS}|everyone|everybody|एवरीवन|(?:aap )?${ALL}`, { after: true }), // hinglish-ok: who is greeted
  rule('announcement', '(?:toh? )?(?:aaj ki(?: is)?|is) video (?:mein|me)|आज की(?: इस)? वीडियो में|इस वीडियो में', { sure: true }), // hinglish-ok: announcements
  rule('announcement', "in (?:this|today'?s) video", { sure: true }),
  rule('announcement', `(?:toh? )?(?:aaj|आज) (?:main?|mein|hum|ham|मैं|हम) (?:${YOU} )?${TELL}(?: ki| कि)?`, { sure: true }), // hinglish-ok: announcements
  rule('announcement', `(?:main?|mein|hum|ham|मैं|हम) (?:${YOU} )?${TELL}(?: ki| कि)?`, { sure: true, after: true }), // hinglish-ok: announcements
  rule('announcement', "(?:today )?(?:i(?:'m going to|'ll| will| am going to)|we(?:'ll| will)) (?:show|tell|teach) you", { sure: true }),
  rule('filler', `${TOH}|so|chalo|chaliye|तो|चलो`, { after: true, sure: true }), // hinglish-ok: small words between
];

const plain = (word) => word.replace(/[^\p{L}\p{M}\p{N}']/gu, '');
const PAUSE = /[,!?.।…]["”']?$/;
/** Whether he pauses after this word, as it is written. */
export const pausesAfter = (word) => PAUSE.test(word);

/** The lead that starts at word `i`, rule by rule: [{ kind, to }], [] when none starts there. */
function leadFrom(said, i) {
  if (i >= said.length) return [];
  const rest = said.slice(i).map(plain).join(' ');
  for (const { kind, is, sure, after, unless } of RULES) {
    const found = after && i === 0 ? null : rest.match(is);
    if (!found) continue;
    const next = i + found[0].split(' ').length;
    const paused = PAUSE.test(said[next - 1]);
    const [one, two] = [0, 1].map((n) => plain(said[next + n] ?? '').toLowerCase());
    if (!paused && (unless?.has(one) || unless?.has(`${one} ${two}`))) continue;
    const more = leadFrom(said, next);
    if (sure || more.length || next === said.length || paused) return [{ kind, to: next }, ...more];
  }
  return [];
}

/**
 * For the words of a sentence: { words: how many at the start are a greeting or an announcement, kind: what it starts with, greeting: how many of them
 * are greeting, up to the first announcement } or null.
 */
export function leadOf(list) {
  const parts = leadFrom(list.map((w) => w.normalize('NFC')), 0);
  if (!parts.length) return null;
  const announced = parts.findIndex((p) => p.kind === 'announcement');
  const greeting = parts[0].kind !== 'greeting' ? 0 : (announced < 0 ? parts.at(-1) : parts[announced - 1]).to;
  return { words: parts.at(-1).to, kind: parts[0].kind, greeting };
}
