// UI3 step 2 (review F3, F8): words that name a place or a button this look does not have are gone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { home } from '../public/v5/strings/en.home.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { REMAKE } from '../public/v5/strings/en.remake.js';
import { LINKS } from '../public/v5/ui/text-links.js';

test('F3: Home does not offer "ask for a change", nor "make the video again", which not every kind of video has', () => {
  const { line } = home.now.review;
  assert.doesNotMatch(line, /ask for a change/i);
  assert.ok(!line.toLowerCase().includes(REMAKE.render.toLowerCase()), 'an imported, recorded or animated video has no such button on Review');
});

test('F8: the Make voice lines say it is made here (a button opens the panel), never the older app and never a "video page"', () => {
  const lines = [STRINGS.make.voiceNoneFix, STRINGS.make.voiceMismatchFix];
  for (const line of lines) {
    assert.doesNotMatch(line, /video page/i);
    assert.doesNotMatch(line, /older app/);
    assert.match(line, /^Make it /);
  }
  assert.equal(LINKS['the older app'], '/?ui=2');
});
