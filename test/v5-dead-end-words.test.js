// UI3 step 2 (review F3, F8): words that name a place or a button this look does not have are gone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { home } from '../public/v5/strings/en.home.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { REMAKE } from '../public/v5/strings/en.remake.js';
import { LINKS, linked } from '../public/v5/ui/text-links.js';

test('F3: Home does not offer "ask for a change", nor "make the video again", which not every kind of video has', () => {
  const { line } = home.now.review;
  assert.doesNotMatch(line, /ask for a change/i);
  assert.ok(!line.toLowerCase().includes(REMAKE.render.toLowerCase()), 'an imported, recorded or animated video has no such button on Review');
});

test('F8: the Make voice lines name the older app (a link), not a "video page" that this look does not have', () => {
  const lines = [STRINGS.make.voiceNoneFix, STRINGS.make.voiceMismatchFix];
  for (const line of lines) {
    assert.doesNotMatch(line, /video page/i);
    assert.match(line, /the older app/);
    assert.match(String(linked(line)), /<a class="tlink" href="\/\?ui=2">the older app<\/a>/);
  }
  assert.equal(LINKS['the older app'], '/?ui=2');
});
