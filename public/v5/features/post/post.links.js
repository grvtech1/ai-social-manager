// UI3 D1c: a sentence of the Post screen that names Review or the Safety settings gets a link there. The words are never changed; the
// rest goes through linked() as before. The address is built here from the screen's own video id, never from the sentence.
import { html } from '../../core/html.js';
import { linked } from '../../ui/text-links.js';

export function pointed(text, id = null) {
  const sentence = String(text ?? '');
  const places = [['Settings, under Stop and pause', '#/settings/safety'], ['Review', id ? `#/review/${encodeURIComponent(id)}` : null]];
  const found = places.map(([word, href]) => ({ word, href, at: href ? sentence.search(new RegExp(`\\b${word}\\b`)) : -1 })).find((p) => p.at >= 0); // whole words only
  if (!found) return linked(sentence);
  const { word, href, at } = found;
  return html`${linked(sentence.slice(0, at))}<a class="tlink" href="${href}">${word}</a>${linked(sentence.slice(at + word.length))}`;
}
