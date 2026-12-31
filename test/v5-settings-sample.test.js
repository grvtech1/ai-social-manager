// Settings > Captions: a line of caption, drawn as the video draws it, follows what he chooses before it is saved. Nothing is read or sent for it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEditStore, openModel } from '../public/v5/features/settings/settings.model.js';
import { captionsNow, sampleMarkup } from '../public/v5/features/settings/sample.page.js';
import { settings as W } from '../public/v5/strings/en.settings.js';

const SAVED = { style: 'chunk', fontSize: 76, maxWordsPerChunk: 2, maxLines: 2, highlightWord: true, highlightStyle: 'colour', colors: { text: '#FFFFFF', active: '#FFD23F', key: '#22D3EE' } };
const store = (edits = {}) => {
  const s = createEditStore({ settings: { production: { captions: SAVED } }, memory: {} });
  for (const [k, value] of Object.entries(edits)) s.apply(`production.captions.${k}`, value, null);
  return s;
};
const draw = (edits) => String(sampleMarkup(captionsNow(store(edits))));
const said = (markup) => [...markup.matchAll(/<(?:tspan|text)[^>]*>([^<]+)/g)].map((m) => m[1].trim()).join(' ');

test('the sample follows the size and the number of words that were chosen, not only what is saved', () => {
  const first = W.sample.words.split(' ');
  assert.ok(said(draw()).includes(first.slice(0, 2).join(' ')));
  assert.ok(!said(draw()).includes(first[2]));
  assert.ok(said(draw({ maxWordsPerChunk: 4 })).includes(first[3]));
  assert.notEqual(draw({ fontSize: 100 }), draw());
  assert.match(draw(), /#FFD23F/, 'the word that is said has his colour');
  assert.doesNotMatch(draw({ highlightWord: false }), /#FFD23F/);
});

test('word by word moves: a line says so, and no still picture is shown for it', () => {
  const markup = draw({ style: 'kinetic' });
  assert.doesNotMatch(markup, /<svg/);
  assert.ok(markup.includes(W.sample.moves));
});

test('it promises no more than it shows', () => { assert.match(W.sample.title, /roughly/); });

test('a new video starts with the paper strip, so the sample shows it; a choice of his own is shown instead', () => {
  const PAPER = /#FBF6E9/;
  assert.match(draw(), PAPER);
  assert.doesNotMatch(String(sampleMarkup({ ...SAVED, highlightStyle: 'box' })), PAPER);
  assert.doesNotMatch(draw({ highlightWord: false }), PAPER);
});
