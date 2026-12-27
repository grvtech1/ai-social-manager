// Settings > Colours: only the two colours something draws with are offered, and a small picture of each follows the field before Save. The drawing uses the
// same colours in the same places as the code of the videos and of the picture posts; these tests read that code, so the two cannot drift apart.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { colourSample, coloursNow } from '../public/v5/features/settings/colour.sample.js';
import { createEditStore, defOf, CARDS } from '../public/v5/features/settings/settings.model.js';
import { fieldWords, cardView } from '../public/v5/features/settings/settings.view.js';
import { search } from '../public/v5/features/settings/find.model.js';
import { INDEX } from '../public/v5/features/settings/find.index.js';
import { STRINGS as V2 } from '../public/v2/strings/en.js';
import { defs } from '../src/imageposts/visuals.js';
import { depthTitle } from '../src/media/beats.js';

const SAVED = { background: '#0B1020', surface: '#161E3A', primary: '#7C5CFF', accent: '#22D3EE', text: '#F5F7FF', muted: '#A9B1D6' };
const store = (edits = {}) => {
  const s = createEditStore({ settings: { brand: { colors: SAVED } }, memory: {} });
  for (const [k, value] of Object.entries(edits)) s.apply(`brand.colors.${k}`, value, null);
  return s;
};
const draw = (edits) => String(colourSample(coloursNow(store(edits))));
const DEAD = ['background', 'surface', 'text', 'muted'];

test('a colour nothing draws with is not offered: no field, no words, no result of the search', () => {
  for (const k of DEAD) {
    assert.equal(defOf(`brand.colors.${k}`), null, k);
    assert.equal(V2.settingsB.f[`brand.colors.${k}`], undefined, k);
    assert.ok(!INDEX.some((e) => e.path === `brand.colors.${k}`), k);
  }
  assert.ok(defOf('brand.colors.accent') && defOf('brand.colors.primary'));
});

test('the two that are left say what they do, and the search still knows their older names', () => {
  assert.equal(fieldWords('brand.colors.accent').label, 'Highlight colour');
  assert.match(fieldWords('brand.colors.accent').hint, /progress bar/);
  assert.equal(fieldWords('brand.colors.primary').label, 'Second colour');
  assert.match(fieldWords('brand.colors.primary').hint, /picture posts/i);
  for (const [word, path] of [['accent', 'brand.colors.accent'], ['primary', 'brand.colors.primary'], ['progress bar', 'brand.colors.accent']]) {
    assert.ok(JSON.stringify(search(INDEX, word).slice(0, 5)).includes(path), word);
  }
});

test('the picture follows a colour before it is saved, and a value that is no colour is never drawn', () => {
  assert.match(draw(), /#22D3EE/);
  const other = draw({ accent: '#FF0000' });
  assert.match(other, /#FF0000/);
  assert.doesNotMatch(other, /#22D3EE/);
  assert.match(draw({ primary: '#00AA00' }), /#00AA00/);
  assert.doesNotMatch(String(colourSample({ accent: '"><script>', primary: 'red' })), /script|"red"/);
  assert.doesNotMatch(draw(), /style=/);
});

test('it stands in the section of the colours, on the laptop only', () => {
  const card = CARDS.find((c) => c.defs.some((d) => d.path === 'brand.colors.accent'));
  assert.match(String(cardView(card, { store: store() })), /data-colour-sample/);
  assert.doesNotMatch(String(cardView(card, { store: store(), readOnly: true })), /data-colour-sample/);
});

test('the picture post is drawn with the gradients of the real one, the hook with the last line in the highlight colour like the real one', () => {
  const colors = { primary: SAVED.primary, accent: SAVED.accent };
  const real = defs(colors);
  const mine = draw();
  for (const id of ['brandGrad', 'glowCyan', 'glowPink']) {
    const body = (text, name) => text.match(new RegExp(`<(\\w+Gradient) id="${name}"([^>]*)>(.*?)</\\1>`, 's'))?.slice(1).join('|');
    assert.ok(body(real, id), id);
    assert.equal(body(mine, `set-${id}`), body(real, id), id);
  }
  const title = depthTitle('Three free AI tools for your notes', { w: 1080, colors }).hold;
  const fills = [...title.matchAll(/<text[^>]*fill="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([fills.at(0), fills.at(-1)], ['#ffffff', SAVED.accent]);
  const hook = [...mine.matchAll(/<text[^>]*data-hook[^>]*fill="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([hook.at(0), hook.at(-1)], ['#ffffff', SAVED.accent]);
  assert.match(fs.readFileSync(new URL('../src/media/render.js', import.meta.url), 'utf8'), /drawbox=x=0:y=\$\{barY\}:w=iw:h=8:color=white@0\.16/, 'the bar of the sample has this track and height');
});
