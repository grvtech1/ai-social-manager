// The classic script form (public/js/views/studio-editor.js): line 1 follows the recommended hook only when the hook was changed in
// the form, so saving a caption never rewrites the opening line of a video.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openingLine } from '../public/js/opening-line.js';

const hooks = ['First hook', 'Second hook ', 'Third hook'].map((text) => ({ text, angle: 'curiosity', rationale: 'x' }));
const pkg = { hooks, recommendedHook: 1, scenes: [{ narration: 'First you hear this. Second hook' }, { narration: 'Point one' }] };
const typed = (i, text) => hooks.map((h, n) => ({ ...h, text: n === i ? text : h.text.trim() }));

test('the stored opening line stays when the hook was not touched, or only another hook was edited', () => {
  assert.equal(openingLine(pkg, typed(-1), 1), 'First you hear this. Second hook');
  assert.equal(openingLine(pkg, typed(0, 'Edited, not used'), 1), 'First you hear this. Second hook');
});

test('another recommended hook, or new words in it, become the opening line', () => {
  assert.equal(openingLine(pkg, typed(-1), 2), 'Third hook');
  assert.equal(openingLine(pkg, typed(1, 'Second hook, better'), 1), 'Second hook, better');
});

test('the form uses it, and says so under scene 1', () => {
  const form = fs.readFileSync(new URL('../public/js/views/studio-editor.js', import.meta.url), 'utf8');
  assert.match(form, /narration: si === 0 \? openingLine\(original, p\.hooks, p\.recommendedHook\)/);
  assert.doesNotMatch(form, /Narration = the recommended hook\./);
});
