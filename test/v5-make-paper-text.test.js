// P1D D6 round 2: a Paper drawing line says, in plain sight, that its Make button makes the drawings of the whole video in one run.
// The words are the server's (MAKE_TEXT of the Paper adapter); the page keeps them in strings/en.js and a test keeps the two equal.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { detailView } from '../public/v5/features/make/detail.view.js';
import { selectedLine, sideButtons } from '../public/v5/features/make/shot.model.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { MAKE_TEXT } from '../src/looks/adapters/riso.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const make = () => fromMake(structuredClone(FIX.make), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight });

test('the page words and the server words for the Paper drawing button are the same', () => {
  assert.equal(STRINGS.make.makePaper, MAKE_TEXT);
});

test('a Paper drawing line has the one-run text under its buttons; every other look has none', () => {
  const s = make();
  assert.equal(sideButtons(s, selectedLine(s, 'l5'), {}).makeNote, MAKE_TEXT);
  assert.equal(sideButtons(s, selectedLine(s, 'l4'), {}).makeNote, '');
});

test('the text is on the page as a paragraph (not a hover title), for Paper drawing only', () => {
  const s = make();
  const paper = String(detailView(s, selectedLine(s, 'l5'), {}));
  assert.match(paper, new RegExp(`<p class="mk-note mk-paper-run">${MAKE_TEXT.replace(/[()]/g, '\\$&')}</p>`));
  assert.doesNotMatch(paper, /title=/);
  assert.doesNotMatch(String(detailView(s, selectedLine(s, 'l4'), {})), /mk-paper-run/);
});
