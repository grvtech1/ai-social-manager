// R5 P3 hardening (Opus review, SHOULD FIX 3): isPlainCaption checked only \p{Cc}\p{Cf}, so the line separators U+2028 and
// U+2029, the Hangul filler U+3164, the grapheme joiner U+034F and full-width letters ('ｔｈｅ') still reached the burned-in
// caption. A caption is refused when its text changes under the invisible-character stripping or under NFKC normalisation
// (the joiners of Indic and Arabic scripts, the emoji selector after an emoji and the ellipsis are writing and stay).
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-caption-plain.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { isPlainCaption } from '../src/content/edit-propose/text.js';
import { validateProposal } from '../src/content/edit-propose/validate.js';
import { item, makeCtx, makeProject, proposal } from './edit-propose-fixture.js';

const REFUSED = {
  'line separator U+2028': 'Gemini is the free AI',
  'paragraph separator U+2029': 'Gemini is the free AI',
  'Hangul filler U+3164': 'Geminiㅤ is the free AI',
  'Hangul filler U+115F': 'Geminiᅟ is the free AI',
  'half-width Hangul filler U+FFA0': 'Geminiﾠ is the free AI',
  'grapheme joiner U+034F': 'Gem͏ini is the free AI',
  'full-width letters': 'ｔｈｅ free AI',
  'one full-width letter': 'Gemini is thｅ free AI',
  'full-width digits': 'it costs １２ dollars',
  'ligature': 'a ﬁne caption',
  'superscript': 'x² is small',
  'trademark sign': 'Gemini™ is free',
  'no-break space': 'Gemini is the free AI',
  'thin space': 'Gemini is the free AI',
  'variation selector after a letter': 'Gemini️ is free',
  'ideographic variation selector': 'Gemini\u{E0100} is free',
  'selector with no emoji before it': ' ️ is free',
};

for (const [name, caption] of Object.entries(REFUSED)) {
  test(`a caption with ${name} is not plain`, () => {
    assert.equal(isPlainCaption(caption), false, JSON.stringify(caption));
  });
}

const PLAIN = {
  'a normal caption': 'Gemini is the free AI.',
  'punctuation and quotes': "it's 20% off, ok? (yes) - really: \"fine\" “smart” ‘quotes’ — ok",
  'Hinglish': 'yeh nahin chalega, bhai!',
  'the ellipsis': 'wait… what',
  'an emoji with its selector': 'I ❤️ it',
  'an emoji sequence with a joiner and selector': '❤️‍\u{1F525}',
  'a family emoji': '\u{1F468}‍\u{1F469}‍\u{1F467}',
  'Devanagari with a joiner': 'क्‍ष है',
  'Persian with a ZWNJ': 'می‌خواهم',
  'accented letters, composed': 'café naïve',
  'digits and symbols': '3D, 4K & 100%',
};

for (const [name, caption] of Object.entries(PLAIN)) {
  test(`${name} stays a plain caption`, () => {
    assert.equal(isPlainCaption(caption), true, JSON.stringify(caption));
  });
}

test('the proposal checks refuse such a caption with the plain-text reason, and the project is untouched', () => {
  const project = makeProject();
  for (const text of ['Geminiㅤ is the free AI', 'Gemini  is the free AI', 'Ｇemini is the free AI', 'Gem͏ini is the free AI']) {
    const out = validateProposal(proposal(item({ type: 'caption.override', cueIndex: 0, text })), project, makeCtx());
    assert.equal(out.accepted.length, 0, JSON.stringify(text));
    assert.match(out.rejected[0].reason, /plain text/);
  }
});

test('the same caption without the hidden character is still a spelling fix', () => {
  const out = validateProposal(proposal(item({ type: 'caption.override', cueIndex: 0, text: 'Gemini is the free AI' })), makeProject(), makeCtx());
  assert.equal(out.accepted.length, 1);
});
