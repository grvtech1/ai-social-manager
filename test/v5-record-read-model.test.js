// UI3 step 6: the pure side of reading a script line by line: the place kept after a reload, the text size, the keys.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readPlace, savePlace, readSize, saveSize, fingerprint, keyAction, prompterKey, lineCues, SIZE_STEPS, DEFAULT_SIZE_STEP } from '../public/v5/features/record/read.model.js';

const memory = (seed = {}) => {
  const data = { ...seed };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); } };
};
const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
const LINES = Object.freeze(['One.', 'Two.', 'Three.']);
const press = (key, extra = {}) => ({ key, target: { closest: () => null }, ...extra });

test('a saved place comes back after a reload', () => {
  const s = memory();
  savePlace(s, 'vid1', 2, LINES);
  assert.equal(readPlace(s, 'vid1', LINES), 2);
});

test('no saved place, a damaged one, or another video starts at the first line', () => {
  assert.equal(readPlace(memory(), 'vid1', LINES), 0);
  assert.equal(readPlace(memory({ 'v5.record.place.vid1': '{nope' }), 'vid1', LINES), 0);
  const s = memory();
  savePlace(s, 'vid1', 2, LINES);
  assert.equal(readPlace(s, 'vid2', LINES), 0);
});

test('a place saved for a script that has changed since is not trusted', () => {
  const s = memory();
  savePlace(s, 'vid1', 2, LINES);
  assert.equal(readPlace(s, 'vid1', ['One.', 'Two changed.', 'Three.']), 0);
  assert.equal(readPlace(s, 'vid1', ['One.']), 0, 'past the end of a shorter script');
});

test('the finished state (past the last line) is a place too', () => {
  const s = memory();
  savePlace(s, 'vid1', 3, LINES);
  assert.equal(readPlace(s, 'vid1', LINES), 3);
});

test('storage that refuses never throws and never loses the screen', () => {
  assert.doesNotThrow(() => savePlace(broken, 'v', 1, LINES));
  assert.equal(readPlace(broken, 'v', LINES), 0);
  assert.equal(readPlace(null, 'v', LINES), 0);
  assert.doesNotThrow(() => savePlace(null, 'v', 1, LINES));
  assert.equal(readSize(broken), DEFAULT_SIZE_STEP);
});

test('the text size is kept and clamped', () => {
  const s = memory();
  saveSize(s, 4);
  assert.equal(readSize(s), 4);
  saveSize(s, 99);
  assert.equal(readSize(s), SIZE_STEPS.length - 1);
  assert.equal(readSize(memory({ 'v5.record.size': 'abc' })), DEFAULT_SIZE_STEP);
});

test('the fingerprint differs when a line differs and is the same when it does not', () => {
  assert.equal(fingerprint(LINES), fingerprint([...LINES]));
  assert.notEqual(fingerprint(LINES), fingerprint(['One.', 'Two.', 'Three!']));
});

test('keys: Space and Right arrow go on, Left goes back, plus and minus change the size, R records', () => {
  assert.equal(keyAction(press(' ')), 'next');
  assert.equal(keyAction(press('ArrowRight')), 'next');
  assert.equal(keyAction(press('ArrowLeft')), 'back');
  assert.equal(keyAction(press('+')), 'sizeUp');
  assert.equal(keyAction(press('=')), 'sizeUp');
  assert.equal(keyAction(press('-')), 'sizeDown');
  assert.equal(keyAction(press('r')), 'record');
  assert.equal(keyAction(press('R')), 'record');
  assert.equal(keyAction(press('Escape')), 'escape');
});

test('keys: typing, modifiers, repeats and a focused button are not ours', () => {
  const typing = { closest: (sel) => (sel.includes('input') ? {} : null) };
  assert.equal(keyAction(press(' ', { target: typing })), null);
  assert.equal(keyAction(press('+', { ctrlKey: true })), null, 'browser zoom');
  assert.equal(keyAction(press('r', { metaKey: true })), null, 'reload');
  assert.equal(keyAction(press('ArrowRight', { repeat: true })), null);
  assert.equal(keyAction(press('a')), null);
  assert.equal(keyAction(press(' ', { defaultPrevented: true })), null);
  const onButton = { closest: (sel) => (sel.includes('button') ? {} : null) };
  assert.equal(keyAction(press(' ', { target: onButton })), null, 'Space presses the button');
  assert.equal(keyAction(press('ArrowRight', { target: onButton })), 'next');
});

test('prompter keys: Space starts or pauses, Up and Down change the speed, M mirrors, F is full screen', () => {
  assert.equal(prompterKey(press(' ')), 'toggle');
  assert.equal(prompterKey(press('ArrowUp')), 'faster');
  assert.equal(prompterKey(press('ArrowDown')), 'slower');
  assert.equal(prompterKey(press('m')), 'mirror');
  assert.equal(prompterKey(press('f')), 'full');
  assert.equal(prompterKey(press('x')), null);
  assert.equal(prompterKey(press(' ', { target: { closest: (s) => (s.includes('button') ? {} : null) } })), null);
});

test('the cues of every line come from the existing recording card: stress words, pauses, energy, pace', () => {
  const detail = { item: { title: 'T' }, version: { package: { scenes: [
    { narration: 'Stop doing this now', delivery: { cue: 'Stop *doing* this / now', energy: 'high', pace: 'slow' } },
    { narration: 'Plain line.' },
  ] } } };
  const { lines, cues } = lineCues(detail);
  assert.deepEqual([...lines], ['Stop doing this now', 'Plain line.']);
  assert.equal(cues[0].energy, 'high');
  assert.equal(cues[0].pace, 'slow');
  assert.ok(cues[0].parts.some((p) => p.stress && p.word === 'doing'));
  assert.ok(cues[0].parts.some((p) => p.pause === 'short'));
  assert.equal(cues[1], null);
});

test('keys on a take player (audio or video) belong to the player, not to the script', () => {
  const player = { closest: (sel) => (/audio|video/.test(sel) ? {} : null) };
  assert.equal(keyAction(press('ArrowLeft', { target: player })), null);
  assert.equal(keyAction(press(' ', { target: player })), null);
});
