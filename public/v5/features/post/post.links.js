// UI3 D1c: a sentence of the Post screen that names Review or the Safety settings gets a link there. The words are never changed; the
// rest goes through linked() as before. The address is built here from the screen's own video id, never from the sentence.
import { html } from '../../core/html.js';
import { linked } from '../../ui/text-links.js';

export function pointed(text, id = null) {
  const sentence = String(text ?? '');
  const places = [['Safety settings', '#/settings/safety'], ['Review', id ? `#/review/${encodeURIComponent(id)}` : null]];
  const found = places.find(([word, href]) => href && sentence.includes(word));
  if (!found) return linked(sentence);
  const [word, href] = found;
  const at = sentence.indexOf(word);
  return html`${linked(sentence.slice(0, at))}<a class="tlink" href="${href}">${word}</a>${linked(sentence.slice(at + word.length))}`;
}
