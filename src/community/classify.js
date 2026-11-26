// English, Hinglish (Hindi in Roman letters) and Hindi: the audience writes in all three, and a
// correction or a question must be seen whichever one it is in. Pure module so community/comments
// and community/keyword-dm share classification without circular dependencies.
const SPAM = /(https?:\/\/|www\.|\bdm me\b|\bcheck my (page|channel|profile)\b|\bfollow back\b|\bcrypto\b|\bforex\b|\binvest(ment)? (plan|opportunity)\b|\bwhats ?app (me|karo|kare)\b|\bearn \$?\d+|\b(paise|paisa) kama(o|ye|iye)\b|\bghar baithe\b)/i; // hinglish-ok: spam regex matching viewer Hinglish
const SENSITIVE = /\b(kill|suicide|self[- ]harm|rape|terror|nude|address is|phone number is|hate you|idiot|stupid|pagal|bewakoof|bevkoof|gadha|kutt[ae]|kamin[ae]|haram[iz]ad[ae]?|harami|chutiy[ae]|g[a]+ndu|madarchod|bh?enchod|mar ja)\b/i; // hinglish-ok: abuse regex matching viewer Hinglish
const CORRECTION = /\b(wrong|incorrect|not true|false|outdated|mistake|actually|misleading|that'?s not|no longer|inaccurate|error|galat|gal[a]?t|sahi nahi[n]?|aisa nahi[n]?|puran[aie]|jhooth|jhoot)\b|(गलत|ग़लत|सही नहीं|झूठ)/i; // hinglish-ok: correction regex matching viewer Hinglish
// "kya baat hai" is praise, not a question.
const HINGLISH_PRAISE = /\b(kya baat|shukriya|dhanyava+d|dhanyawa+d|bahut (acch?a|achh?a|badhiya|badiya|sahi)|badhiya|mast|zabardast|jabardast|kama+l|maza aa gaya|kaam aa gaya)\b|(धन्यवाद|शुक्रिया|बढ़िया)/i; // hinglish-ok: praise regex matching viewer Hinglish
const QUESTION = /\?|^(how|what|why|can|could|does|do|is|are|which|where|when|should|will)\b|\b(kya|kaise|kaisa|kyun|kyu|kyon|kab|kaha+n?|kaun|kitn[aei]|bata (do|de|dijiye)|batao|bataiye)\b|(क्या|कैसे|क्यों|कब|कहाँ|कहां|कौन|कितना|बताओ)/i; // hinglish-ok: question regex matching viewer Hinglish
const PRAISE = /\b(thanks|thank you|great|love|helpful|awesome|nice|useful|amazing|good one)\b/i;

export function classifyComment(text) {
  const t = String(text ?? '');
  if (SENSITIVE.test(t)) return 'sensitive';
  if (SPAM.test(t)) return 'spam';
  if (CORRECTION.test(t)) return 'correction';
  if (/\bkya baat\b/i.test(t)) return 'praise';
  if (QUESTION.test(t.trim())) return 'question';
  if (PRAISE.test(t) || HINGLISH_PRAISE.test(t)) return 'praise';
  return 'other';
}
