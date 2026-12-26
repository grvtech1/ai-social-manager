// app-core finding 22: a caption over Instagram's 2,200 characters was cut at its end, where the sources, the AI
// sentence and the tags are. The body gives way instead. Made-up sentences only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { instagramMeta } from '../src/scripting/platform.js';

const base = {
  hook: 'Sheet ka total haath se jodna band karo',
  takeaway: 'Total ek line mein',
  cta: 'Save karo',
  sources: [{ publisher: 'Example Blog', url: 'https://example.com/post', title: 'Totals' }],
  disclosures: { syntheticVoice: true },
  hashtags: ['#AI', '#Excel'],
  maxHashtags: 5,
};
const TAIL = '\n\nSave karo\n\nSources: Example Blog (example.com)\n\nNarration uses a synthetic (text-to-speech) voice.\n\n#AI #Excel';

test('a caption that is too long keeps its last lines and shortens the body', () => {
  const { caption } = instagramMeta({ ...base, body: 'Pehle column chuno. '.repeat(200) });
  assert.equal(caption.length <= 2200, true);
  assert.ok(caption.startsWith(`${base.hook}\n\nPehle column chuno.`), 'the hook and the start of the body stay');
  assert.ok(caption.endsWith(`…${TAIL}`), `the end is whole, got: ${caption.slice(-140)}`);
});

test('a caption that fits is left as it was', () => {
  const { caption } = instagramMeta({ ...base, body: 'Pehle column chuno.' });
  assert.equal(caption, `${base.hook}\n\nPehle column chuno.${TAIL}`);
});
