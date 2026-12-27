// Each item of the draft's list of steps says where it acted (spots) and whether it puts something back (back), from its commands alone.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { historyItems } from '../src/content/edit-history.js';

const entry = (command, extra = {}) => ({ command, before: {}, after: {}, at: '2026-12-27T00:00:00.000Z', by: 'owner', ...extra });
const one = (command) => historyItems([entry(command)], 1)[0];

test('a step names its words or its sentences', () => {
  assert.deepEqual(one({ type: 'words.cut', takeId: 't1', cut: true, ranges: [{ firstWord: 4, lastWord: 6 }, { firstWord: 9, lastWord: 9 }] }).spots, [{ takeId: 't1', word: 4 }, { takeId: 't1', word: 9 }]);
  assert.deepEqual(one({ type: 'insert.set', takeId: 't1', fromWord: 3, toWord: 5, look: 'text' }).spots, [{ takeId: 't1', word: 3 }]);
  assert.deepEqual(one({ type: 'speed.range', takeId: 't1', firstWord: 0, lastWord: 2, speed: 1.2 }).spots, [{ takeId: 't1', word: 0 }]);
  assert.deepEqual(one({ type: 'caption.line', lineId: 'l2', hide: true }).spots, [{ lineId: 'l2' }]);
  assert.deepEqual(one({ type: 'lines.decision', lineIds: ['l1', 'l3'], decision: 'drop' }).spots, [{ lineId: 'l1' }, { lineId: 'l3' }]);
});

test('a change of the whole video names no place and is not a putting back', () => {
  const item = one({ type: 'pace.set', speed: 1.02 });
  assert.equal('spots' in item, false);
  assert.equal('back' in item, false);
});

test('putting back is told apart from cutting', () => {
  assert.equal(one({ type: 'words.cut', takeId: 't1', cut: false, ranges: [{ firstWord: 1, lastWord: 1 }] }).back, true);
  assert.equal(one({ type: 'line.decision', lineId: 'l1', decision: null }).back, true);
  assert.equal('back' in one({ type: 'line.decision', lineId: 'l1', decision: 'drop' }), false);
});

test('a batch: every command counts, the same place once; putting back only when all of it puts back', () => {
  const commands = [{ type: 'words.cut', takeId: 't1', cut: true, ranges: [{ firstWord: 4, lastWord: 4 }] }, { type: 'words.cut', takeId: 't2', cut: false, ranges: [{ firstWord: 4, lastWord: 4 }] }, { type: 'line.decision', lineId: 'l1', decision: null }, { type: 'line.decision', lineId: 'l1', decision: null }];
  const item = historyItems([entry(commands[0], { batch: { id: 'b', commands, kinds: commands.map((c) => c.type) } })], 1)[0];
  assert.deepEqual(item.spots, [{ takeId: 't1', word: 4 }, { takeId: 't2', word: 4 }, { lineId: 'l1' }]);
  assert.equal('back' in item, false);
});
