// A YouTube Short's title is cut to about its first 40 characters in the Shorts feed and in search, and search
// brings most of his YouTube views (72 %, review 65). So the topic's main word belongs in those 40 characters.
// Advice, never a blocker.
const VISIBLE = 40;
// Words that name no topic, in English and Hinglish.
const STOP = new Set(('a an and are as at be but by can do for from get got has have how i if in into is it its just more most my new not now of on or so than '
  + 'that the then this to too up use vs was what when which who why will with you your '
  + 'aap aapka aapke aapki ab abhi apna apne aur bhi ek hai hain hi ho ka kab kaha kahan kaise kar karo ke ki ko kya kyon kyun log me mein na nahi ' // hinglish-ok: Hinglish stop-word list for topic extraction
  + 'par pe sab se tak toh wo woh ya ye yeh').split(' '));
const LABEL = 'YouTube title: the topic in its first 40 characters';

// Words of a text (Devanagari vowel signs stay inside their word), lower case, without the ones that name nothing.
const words = (t) => String(t ?? '').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length >= 3 && !STOP.has(w));
// "agents" finds "agent": one plural s off, on both sides.
const stem = (w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/** The topic's main words: the first tags first (its search terms), then the topic's title; at most six. */
export function mainKeywords(pkg) {
  const seen = new Set();
  const out = [];
  for (const w of [...(pkg.platforms?.youtube?.tags ?? []).slice(0, 3).flatMap(words), ...words(pkg.topic?.title)]) {
    if (seen.has(stem(w))) continue;
    seen.add(stem(w));
    out.push(w);
  }
  return out.slice(0, 6);
}

/** One QC check: is one of the topic's main words in the part of the YouTube title Shorts show? */
export function titleKeywordCheck(pkg) {
  const title = String(pkg.platforms?.youtube?.title ?? '');
  const keys = mainKeywords(pkg);
  if (!keys.length) return { id: 'title.keyword', group: 'Platform', label: LABEL, status: 'pass', detail: 'No topic words to look for (no tags, and the topic title has only short words).', fix: null };
  const shown = new Set(words(title.slice(0, VISIBLE)).map(stem));
  const hit = keys.find((k) => shown.has(stem(k)));
  const visible = title.length > VISIBLE ? `${title.slice(0, VISIBLE)}…` : title;
  return hit
    ? { id: 'title.keyword', group: 'Platform', label: LABEL, status: 'pass', detail: `"${hit}" is in what Shorts show: "${visible}".`, fix: null }
    : { id: 'title.keyword', group: 'Platform', label: LABEL, status: 'warn', detail: `Shorts show "${visible}", and none of the topic's words (${keys.slice(0, 3).map((k) => `"${k}"`).join(', ')}) is in it. Most of your YouTube views come from search.`, fix: `Start the title with the topic, e.g. "${keys[0]} …" (Edit → YouTube title).` };
}
