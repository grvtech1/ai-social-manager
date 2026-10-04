// Words and patterns that make a script or caption read like generic AI output. Viewers (and
// platforms' "unoriginal content" filters) notice them; real creators rarely talk this way.
// Each entry: [pattern, plainer alternative].
export const AI_TELLS = [
  [/\bdelv(e|es|ing)\b/i, 'look at / dig into'],
  [/\b(let'?s )?dive (in|into|deep)\b|\bdeep dive\b/i, 'let me show you / here is how'],
  [/\bgame[- ]?changer\b|\bgame[- ]?changing\b/i, 'say what it changes, concretely'],
  [/\bunlock (the |your )?(full )?(power|potential)\b|\bunleash\b/i, 'say what it lets you do'],
  [/\bharness(ing)? the power\b/i, 'use'],
  [/\bin today'?s (fast[- ]paced|digital|ever[- ]evolving|modern) (world|age|landscape)\b/i, 'cut it — start with the point'],
  [/\bever[- ]evolving\b|\bever[- ]changing landscape\b/i, 'cut it'],
  [/\bnavigat(e|ing) the (complex|ever|world|landscape)/i, 'deal with / handle'],
  [/\brevolutioni[sz](e|es|ing)\b/i, 'change / improve (and say how)'],
  [/\bseamless(ly)?\b/i, 'smoothly / without extra steps'],
  [/\belevate your\b|\bsupercharge\b|\btake (it|your \w+) to the next level\b/i, 'say the concrete result'],
  [/\bit'?s (important|worth) (to note|noting)\b|\bit is important to note\b/i, 'just say it'],
  [/\bin conclusion\b|\bin summary\b|\bto sum up\b/i, 'end with the takeaway itself'],
  [/\bwhether you'?re an? .{2,40} or an? /i, 'name one person you are talking to'],
  [/\bembark on\b|\ba testament to\b|\btapestry\b|\brealm\b|\bplethora\b|\bmyriad\b/i, 'plain words'],
  [/\bfurthermore\b|\bmoreover\b/i, 'and / also'],
  [/\bleverag(e|ing)\b|\butili[sz](e|ing)\b/i, 'use'],
  [/\bcutting[- ]edge\b|\bgroundbreaking\b|\bstate[- ]of[- ]the[- ]art\b/i, 'new (and say what is new)'],
  [/\bwithout further ado\b|\bbuckle up\b|\bstay tuned\b/i, 'cut it'],
  [/\bin the world of\b|\bwhen it comes to\b/i, 'with / for'],
];

/** Find AI-sounding phrases. `avoid` = your own list from Brand memory ("Avoid"). */
export function aiTells(texts, avoid = []) {
  const found = new Map();
  for (const [where, text] of texts) {
    const t = String(text ?? '');
    for (const [re, instead] of AI_TELLS) {
      const m = t.match(re);
      if (m && !found.has(m[0].toLowerCase())) found.set(m[0].toLowerCase(), { phrase: m[0], where, instead });
    }
    for (const phrase of avoid) {
      const p = String(phrase).trim();
      if (p.length >= 3 && t.toLowerCase().includes(p.toLowerCase()) && !found.has(p.toLowerCase())) found.set(p.toLowerCase(), { phrase: p, where, instead: 'on your Avoid list (Brand memory)' });
    }
  }
  // Em-dash pile-ups and hashtag stuffing read as machine-written too.
  // (Spoken lines only: quoted page titles in the source list keep their own punctuation.)
  const dashes = texts.filter(([where]) => where === 'narration' || where === 'hook').reduce((n, [, t]) => n + (String(t ?? '').match(/—/g) ?? []).length, 0);
  if (dashes > 4) found.set('—', { phrase: `${dashes} em dashes`, where: 'text', instead: 'use full stops and commas' });
  return [...found.values()];
}
