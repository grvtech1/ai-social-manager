// App v5 Settings, Captions: one line of a caption as the video draws it (the drawing of the Edit screen, edit/cap.sample.js), that follows the style, the size
// and the number of words while he chooses, before Save. Nothing is read or sent. Word by word moves, so no still picture stands for it: a line says so.
import { html } from '../../core/html.js';
import { settings as W } from '../../strings/en.settings.js';
import { captionStyle } from '../edit/cap.model.js';
import { captionSpot, sampleView } from '../edit/cap.sample.js';
import { withCaptionLook } from '../edit/capfx/new-video.js';
import { createMeasure } from '../edit/cap.stage.js';
import { colourSample, coloursNow } from './colour.sample.js';
import { valueNow } from './settings.model.js';

const AT = 'production.captions';
const FOLLOWS = Object.freeze(['style', 'fontSize', 'maxWordsPerChunk', 'highlightWord', 'maxLines', 'maxCharsPerLine']);

/** The saved caption settings with what he has chosen on top of them. */
export const captionsNow = (store) => ({ ...store.baselineValue(AT), ...Object.fromEntries(FOLLOWS.map((k) => [k, valueNow(store, `${AT}.${k}`)])) });

/** The captions of a new video made with these settings (edit/capfx/new-video.js), as captionStyle() reads them. */
export const newVideoLook = (captions) => captionStyle(withCaptionLook({}, { production: { captions } }, { isNew: true }), { production: { captions } });

export function sampleMarkup(captions, measure) {
  if (captions.style === 'kinetic') return html`<p class="set-hint">${W.sample.moves}</p>`;
  const settings = { production: { captions } };
  const look = newVideoLook(captions);
  const words = W.sample.words.split(' ').slice(0, look.maxWords).map((text) => ({ text }));
  return html`<figure class="set-sample"><figcaption class="set-hint">${W.sample.title}</figcaption>${sampleView({ words, look, spot: captionSpot(null, settings), measure })}</figure>`;
}

export function mountSample({ view, store, doc }) {
  const measure = createMeasure(doc);
  const put = (where, markup) => { const slot = view.querySelector(where); if (slot) slot.innerHTML = String(markup()); };
  const redraw = () => {
    put('[data-caption-sample]', () => sampleMarkup(captionsNow(store), measure));
    put('[data-colour-sample]', () => colourSample(coloursNow(store)));
  };
  doc?.fonts?.load?.('800 60px Caption').then(redraw).catch(() => {}); // the letters are measured again once the font is there
  return { redraw };
}
