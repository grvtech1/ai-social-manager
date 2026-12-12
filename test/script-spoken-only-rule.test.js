// Script A/B round 2 (12 Dec): of the trial rules, only "narration holds only spoken words" showed a real gain
// (scripts with notes or marks the voice would read out: 1 of 16 without it, 0 of 16 with it). It goes into the live prompt.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import './helpers.js';
import { SPOKEN_ONLY_RULE } from '../src/scripting/generate.js';

test('the spoken-words rule bans notes, emphasis marks, brackets and stage directions in narration', () => {
  assert.match(SPOKEN_ONLY_RULE, /only the words .* say out loud/i);
  assert.match(SPOKEN_ONLY_RULE, /no stage directions/i);
  assert.match(SPOKEN_ONLY_RULE, /\/\/ /);
  assert.match(SPOKEN_ONLY_RULE, /\*word\*/);
  assert.match(SPOKEN_ONLY_RULE, /no brackets/i);
});

test('the spoken-words rule is one of the craft rules of the script prompt', () => {
  const source = fs.readFileSync(new URL('../src/scripting/generate.js', import.meta.url), 'utf8');
  assert.match(source, /'CRAFT RULES',[\s\S]*?\n\s+SPOKEN_ONLY_RULE,\n[\s\S]*?'PACKAGING'/);
});
