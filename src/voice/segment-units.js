// Split scenes' narration into units of 2-3 sentences for the IndicF5 kernel. One unit per line
// in the kernel's units.json; shorter units give the model a cleaner reference window and let
// the pick step compare takes fairly.
const MAX_SENTENCES = 3;

/** Sentence boundaries: ? ! and the Devanagari danda (।) and double danda (॥); a full stop only when a space (or the end, or a closing quote or bracket and then a space) follows, so 5.2, v2.1 and ep.2 stay whole. */
const SENT_END = /(?:[?!।॥]+|\.+[\u201D\u2019"')\]]*(?=\s|$))\s*/g;

/**
 * Split a narration string into its sentences. Trailing whitespace is trimmed; empty strings
 * (from double punctuation) are removed.
 */
function sentences(narration) {
  const text = String(narration ?? '').trim();
  if (!text) return [];
  const parts = [];
  let prev = 0;
  let m;
  const re = new RegExp(SENT_END.source, 'g');
  while ((m = re.exec(text)) !== null) {
    const end = m.index + m[0].length;
    const part = text.slice(prev, end).trim();
    if (part) parts.push(part);
    prev = end;
  }
  const tail = text.slice(prev).trim();
  if (tail) parts.push(tail);
  // If the regex found nothing (no punctuation at all), treat the whole narration as one sentence.
  return parts.length ? parts : [text];
}

/** Zero-pad a number to two digits for unit ids: 1 → '01', 12 → '12'. */
const pad2 = (n) => String(n).padStart(2, '0');

/**
 * Split each scene's narration into units of at most MAX_SENTENCES sentences each.
 * Returns `[{ id, sceneId, text }]`. Ids are unique across all scenes: u01, u02, …
 */
export function segmentUnits(scenes) {
  const units = [];
  let n = 0;
  for (const scene of scenes) {
    const sents = sentences(scene.narration);
    // Group sentences into chunks of at most MAX_SENTENCES.
    for (let i = 0; i < sents.length; i += MAX_SENTENCES) {
      n += 1;
      const chunk = sents.slice(i, i + MAX_SENTENCES).join(' ');
      units.push({ id: `u${pad2(n)}`, sceneId: scene.id, text: chunk });
    }
  }
  return units;
}
