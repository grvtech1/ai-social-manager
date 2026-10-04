// Cards for a quiz: answer options marked A, B, C instead of 1, 2, 3, and points that appear
// when the sentence naming them starts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from './helpers.js';
import { visualSchema } from '../src/content/package-schema.js';
import { sceneSvg } from '../src/media/slides.js';
import { revealTimes } from '../src/media/render.js';

test('a point appears as the sentence that names it begins, not at its last word', () => {
  // "Phir chat mein likho: Sirf mere notes use karo. Aur ek sawaal poochho. Mere jawab ka wait karo."
  const spans = [['Phir', 0.2], ['chat', 0.5], ['mein', 0.8], ['likho:', 1.1], ['Sirf', 1.9], ['mere', 2.2], ['notes', 2.5], ['use', 2.6], ['karo.', 2.7], ['Aur', 3.0], ['ek', 3.2], ['sawaal', 3.4], ['poochho.', 3.9], ['Mere', 4.8], ['jawab', 5.0], ['ka', 5.3], ['wait', 5.5], ['karo.', 5.9]];
  const wordTimes = spans.map(([text, startRel]) => ({ text, startRel, start: startRel, end: startRel + 0.25 }));
  const narration = spans.map(([w]) => w).join(' ');
  const visual = { type: 'bullets', heading: 'Chat mein ye likho', items: ['Sirf mere notes use karo', 'Ek sawaal poochho', 'Mere jawab ka wait karo'] };
  const t = revealTimes(visual, narration, 8, 4, wordTimes);
  assert.equal(t[0], 0);
  assert.ok(t[1] <= 0.8, 'a heading never sits alone for long');
  assert.ok(Math.abs(t[2] - (3.0 - 0.15)) < 0.01, `"Ek sawaal poochho" at the start of its sentence (3.0 s), got ${t[2]}`);
  assert.ok(Math.abs(t[3] - (4.8 - 0.15)) < 0.01, `"Mere jawab ka wait karo" at the start of its sentence (4.8 s), got ${t[3]}`);
  // Without sentence punctuation in the words (some transcripts), the key word itself is the cue.
  const bare = wordTimes.map((w) => ({ ...w, text: w.text.replace(/[.:]/g, '') }));
  const u = revealTimes(visual, narration, 8, 4, bare);
  assert.ok(Math.abs(u[2] - (3.9 - 0.15)) < 0.01, `no punctuation: at "poochho" (3.9 s), got ${u[2]}`);
});

const quiz = { type: 'bullets', heading: 'Cookies clear karne ke baad?', items: ['Dobara sign in karna padega', 'Online account delete ho jayega', 'Pages turant fast load honge'], marker: 'letter' };
const markers = (svg) => [...svg.matchAll(/text-anchor="middle">([^<]+)</g)].map((m) => m[1]);

test('bullets can be marked with letters for answer options', () => {
  assert.equal(visualSchema.safeParse(quiz).success, true);
  assert.equal(visualSchema.safeParse({ ...quiz, marker: 'roman' }).success, false);
  const settings = defaultSettings();
  assert.deepEqual(markers(sceneSvg({ visual: quiz, settings, sourceLine: null, asset: null, frame: null }).svg), ['A', 'B', 'C']);
  const { marker: _none, ...numbered } = quiz;
  assert.deepEqual(markers(sceneSvg({ visual: numbered, settings, sourceLine: null, asset: null, frame: null }).svg), ['1', '2', '3'], 'numbers stay the default');
});
