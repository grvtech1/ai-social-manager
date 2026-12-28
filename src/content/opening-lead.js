// Pure: how much of the start of a sentence is a greeting ("Namaste doston,") or an announcement ("aaj ki video mein"), in words. Only what is
// sure: a word that can also start a real sentence counts when a pause mark, the next of these, or the end of the sentence follows it.
// The words are read as he said them, in Roman or in Hindi letters.

const ALL = "(?:sab(?:hi)?(?: ka| ko| log)?|doston?|दोस्तों|दोस्तो|आप सब(?: का| को)?)"; // hinglish-ok: words of a greeting
const YOU = '(?:aap(?:ko| sab ko| sabko| logon ko)?|tumhe|tumko|आपको)'; // hinglish-ok: words of an announcement
const TELL = '(?:bataunga|bataungi|batane wala hoon|batane wali hoon|dikhaunga|dikhaungi|batayenge|dikhayenge|dekhenge|sikhenge|baat karenge|बताऊंगा|बताऊंगी|दिखाऊंगा|दिखाऊंगी|देखेंगे)'; // hinglish-ok: words of an announcement
const end = '(?= |$)';
const rule = (kind, text, more = {}) => ({ kind, is: new RegExp(`^(?:${text})${end}`, 'iu'), ...more });

// sure: it is never the start of anything else. after: only behind another of these.
const RULES = [
  rule('greeting', 'namaste|namaskaa?r|salaam|assalam[ou]? ?alaikum|good (?:morning|afternoon|evening)|नमस्ते|नमस्कार', { sure: true }), // hinglish-ok: greetings
  rule('greeting', `(?:aap (?:sab )?ka )?(?:bahut )?swagat hai(?: aap (?:sab )?ka)?(?: (?:mere|hamare|is) (?:channel|video) (?:par|pe|mein|me))?`, { sure: true }), // hinglish-ok: greetings
  rule('greeting', "welcome(?: back)? to (?:my|our|the|this) (?:channel|video|page)", { sure: true }),
  rule('greeting', "hi+|hello|hey|welcome(?: back)?|what'?s up|हेलो|हैलो|हाय"),
  rule('greeting', `(?:aap sab )?(?:kaise (?:ho|hain?)|kya haal(?: chaal)?(?: hai| hain)?)(?: aap)?(?: ${ALL})?`), // hinglish-ok: greetings
  rule('greeting', '(?:toh? )?(?:doston?|दोस्तों|दोस्तो)', { sure: true }), // hinglish-ok: greetings
  rule('greeting', `guys|friends|everyone|everybody|(?:aap )?${ALL}|ji`, { after: true }), // hinglish-ok: who is greeted
  rule('announcement', '(?:toh? )?(?:aaj ki(?: is)?|is) video (?:mein|me)|आज की(?: इस)? वीडियो में|इस वीडियो में', { sure: true }), // hinglish-ok: announcements
  rule('announcement', "in (?:this|today'?s) video", { sure: true }),
  rule('announcement', `(?:toh? )?(?:aaj|आज) (?:main?|mein|hum|ham|मैं|हम) (?:${YOU} )?${TELL}(?: ki| कि)?`, { sure: true }), // hinglish-ok: announcements
  rule('announcement', `(?:main?|mein|hum|ham|मैं|हम) (?:${YOU} )?${TELL}(?: ki| कि)?`, { sure: true, after: true }), // hinglish-ok: announcements
  rule('announcement', "(?:today )?(?:i(?:'m going to|'ll| will| am going to)|we(?:'ll| will)) (?:show|tell|teach) you", { sure: true }),
  rule('filler', 'toh?|so|chalo|chaliye|तो|चलो', { after: true, sure: true }), // hinglish-ok: small words between
];

const plain = (word) => word.replace(/[^\p{L}\p{M}\p{N}']/gu, '');
const PAUSE = /[,!?.।…]["”']?$/;

/** The end of the lead that starts at word `i`: `i` itself when none does. */
function leadEnd(words, i) {
  if (i >= words.length) return i;
  const rest = words.slice(i).map(plain).join(' ');
  for (const { is, sure, after } of RULES) {
    const found = after && i === 0 ? null : rest.match(is);
    if (!found) continue;
    const next = i + found[0].split(' ').length;
    const to = leadEnd(words, next);
    if (sure || to > next || next === words.length || PAUSE.test(words[next - 1])) return to;
  }
  return i;
}

/** { words: how many words of the start are a greeting or an announcement, kind: what it starts with } for the words of a sentence, or null. */
export function leadOf(words) {
  const count = leadEnd(words, 0);
  if (!count) return null;
  const text = words.map(plain).join(' ');
  return { words: count, kind: RULES.find((r) => !r.after && r.is.test(text)).kind };
}
