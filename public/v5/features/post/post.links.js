// UI3 D1c: a sentence of the Post screen that names Check or "Stop and pause" in Settings gets a link there. The words are never changed; the
// rest goes through linked() as before. The address is built here from the screen's own video id, never from the sentence.
import { html } from '../../core/html.js';
import { linked } from '../../ui/text-links.js';

export function pointed(text, id = null) {
  const sentence = String(text ?? '');
  // "Check" is also a verb ("Check the platform"): it is the screen only after "in", "to" or "Open". "Review" is what the server still writes.
  const check = id ? `#/review/${encodeURIComponent(id)}` : null;
  const places = [['Settings, under Stop and pause', '#/settings/safety', /\bSettings, under Stop and pause\b/], ['Check', check, /(?<=\b(?:in|to|Open) )Check\b/], ['Review', check, /\bReview\b/]];
  const found = places.map(([word, href, re]) => ({ word, href, at: href ? sentence.search(re) : -1 })).find((p) => p.at >= 0); // whole words only
  if (!found) return linked(sentence);
  const { word, href, at } = found;
  return html`${linked(sentence.slice(0, at))}<a class="tlink" href="${href}">${word}</a>${linked(sentence.slice(at + word.length))}`;
}
