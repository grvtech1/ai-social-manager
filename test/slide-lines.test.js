// The slide editor's plain-line form of chat messages and timeline events: every round trip gives back what it got,
// and odd lines are read the forgiving way (no "in |" = their message; no "|" in an event = an empty text the post
// rules then refuse).
import test from 'node:test';
import assert from 'node:assert/strict';
import { eventLines, messageLines, parseEvents, parseMessages } from '../public/js/views/slide-lines.js';
import { TEMPLATE_SAMPLES } from '../src/imageposts/templates/samples.js';

test('chat messages: lines and back, with and without a time, and a "|" inside a message', () => {
  for (const s of TEMPLATE_SAMPLES.chat.slides.filter((x) => x.type === 'chat')) {
    assert.deepEqual(parseMessages(messageLines(s.messages)), s.messages.map((m) => ({ ...m, time: m.time ?? null })));
  }
  const odd = [{ from: 'out', text: 'Haan | nahi, dono theek', time: null }, { from: 'in', text: 'Ok', time: '9:44 PM' }];
  assert.deepEqual(parseMessages(messageLines(odd)), odd);
  assert.deepEqual(parseMessages('Beta, kab aaoge?'), [{ from: 'in', text: 'Beta, kab aaoge?', time: null }]);
  assert.deepEqual(parseMessages('OUT | Kal aaunga | 21.05'), [{ from: 'out', text: 'Kal aaunga', time: '21.05' }]);
  assert.deepEqual(parseMessages('\n  \nin | Hi\n'), [{ from: 'in', text: 'Hi', time: null }]);
});

test('timeline events: lines and back, the turning point keeps its mark, a line without "|" has no text', () => {
  const events = TEMPLATE_SAMPLES.breaking.slides.find((x) => x.type === 'timeline').events;
  assert.deepEqual(parseEvents(eventLines(events)), events);
  assert.deepEqual(parseEvents('! 28 SEP | Pata chala | 2 mahine baad'), [{ when: '28 SEP', text: 'Pata chala | 2 mahine baad', key: true }]);
  assert.deepEqual(parseEvents('USI RAAT'), [{ when: 'USI RAAT', text: '' }]);
});
