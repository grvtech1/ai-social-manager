// The five older looks stay as they were, to the letter: what is burned into the video and what the player draws are held to files stored before the
// three moving looks were built (test/fixtures/caption-looks/). A video that had one of them keeps exactly it.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { assOf, OLD_STYLES, svgOf } from './caption-looks-cases.js';

const stored = (name) => fs.readFileSync(path.join('test', 'fixtures', 'caption-looks', name), 'utf8');

for (const style of OLD_STYLES) {
  test(`${style}: the file of the video is the stored one, byte for byte`, () => {
    assert.equal(assOf(style), stored(`old-${style}.ass.txt`));
  });
  test(`${style}: the player draws what it drew`, () => {
    assert.equal(svgOf(style), stored(`old-${style}.svg.txt`));
  });
}
