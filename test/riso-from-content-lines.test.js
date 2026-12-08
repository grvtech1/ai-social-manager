// src/riso/from-content/lines.js: a video's script -> numbered Riso script lines + voice units in Devanagari.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { scriptLines, scriptMarkdown, voiceUnits } = await import('../src/riso/from-content/lines.js');

const pkg = (...narrations) => ({ scenes: narrations.map((narration) => ({ narration })) });
/** A fake AI that "transliterates" every word to one Devanagari word and records what it was asked. */
function fakeCall({ bad = 0, dev = () => 'शब्द' } = {}) {
  const asked = [];
  const call = async ({ user }) => {
    asked.push(user);
    const units = [...user.matchAll(/^Unit (u\d+) \(scene \w+\): (.*)$/gm)].map(([, id, text]) => ({
      id, tokens: text.split(/\s+/).map((w) => ({ dev: dev(w), rom: asked.length <= bad ? 'changed' : w })),
    }));
    return { data: { units } };
  };
  return { call, asked };
}

test('scriptLines: one numbered line per spoken line of the script, 1..N', () => {
  assert.deepEqual(scriptLines(pkg('Aap ChatGPT ko expert bolte ho?', 'Ye galat hai.')), [
    { n: 1, text: 'Aap ChatGPT ko expert bolte ho?', sentences: ['Aap ChatGPT ko expert bolte ho?'] },
    { n: 2, text: 'Ye galat hai.', sentences: ['Ye galat hai.'] },
  ]);
});

test('scriptLines: a long spoken line is split only at sentence ends, never inside a sentence', () => {
  const a = 'Ek do teen chaar paanch chhe saat aath.';
  const b = 'Nau das gyarah barah terah chaudah pandrah, aur ye sentence bahut hi zyada lamba hai bilkul.';
  const c = 'Bas itna.';
  const lines = scriptLines(pkg(`${a} ${b} ${c}`));
  assert.deepEqual(lines.map((l) => l.text), [a, `${b} ${c}`]);
  assert.deepEqual(lines.map((l) => l.n), [1, 2]);
});

test('scriptLines: 3.5 and GPT-4.1 are not sentence ends; curly quotes, long dashes and emoji are made plain', () => {
  const [line] = scriptLines(pkg('GPT-4.1 ka “score” 3.5 hai — sach mein 🔥'));
  assert.equal(line.text, 'GPT-4.1 ka "score" 3.5 hai, sach mein');
});

test('scriptLines: an empty script, or one with too many lines, is refused in plain words', () => {
  assert.throws(() => scriptLines(pkg('', '  ')), { code: 'riso_no_script' });
  assert.throws(() => scriptLines({}), { code: 'riso_no_script' });
  assert.throws(() => scriptLines(pkg(...Array.from({ length: 100 }, () => 'Ek line.'))), { code: 'riso_script_too_long' });
});

test('scriptMarkdown: the numbered form the engine reads, one line each', () => {
  const md = scriptMarkdown('A title\nwith a break', scriptLines(pkg('Pehli line.', 'Doosri line.')));
  assert.equal(md, '## A title with a break\n\n1. Pehli line.\n2. Doosri line.\n');
});

test('voiceUnits: one unit a sentence in Devanagari, ids u2000.., each naming its line, the pauses of the script kept', async () => {
  const { call } = fakeCall({ dev: (w) => ({ 'Haan,': 'हाँ', 'theek': 'ठीक,', 'hai.': 'है।', 'Kya': 'क्या', 'sach?': 'सच' }[w] ?? w) });
  const units = await voiceUnits(scriptLines(pkg('Haan, theek hai. Kya sach sach?')), { call });
  assert.deepEqual(units, [
    { id: 'u2000', lines: [1], text: 'हाँ, ठीक है।' },
    { id: 'u2001', lines: [1], text: 'क्या sach सच?' },
  ]);
});

test('voiceUnits: a tiny sentence is said with its neighbour in the same line', async () => {
  const { call } = fakeCall();
  const units = await voiceUnits(scriptLines(pkg('Nahi. Ye sach nahi hai.', 'Ye doosri line hai. Samjhe?')), { call });
  assert.deepEqual(units.map((u) => [u.lines[0], u.text]), [[1, 'शब्द। शब्द शब्द शब्द शब्द।'], [2, 'शब्द शब्द शब्द शब्द। शब्द?']]);
});

test('voiceUnits: a changed word is refused, and the retry tells the AI why (a repeated prompt would come from the cache)', async () => {
  const ai = fakeCall({ bad: 1 });
  const units = await voiceUnits(scriptLines(pkg('Ye sach hai.')), { call: ai.call });
  assert.equal(units.length, 1);
  assert.equal(ai.asked.length, 2);
  assert.notEqual(ai.asked[0], ai.asked[1]);
  assert.match(ai.asked[1], /word mismatch/);
});

test('voiceUnits: gives up after three answers with a changed word', async () => {
  const ai = fakeCall({ bad: 9 });
  await assert.rejects(voiceUnits(scriptLines(pkg('Ye sach hai.')), { call: ai.call }), (err) => err.code === 'transliterate_word_mismatch' && /^The AI could not/.test(err.message) && !/u2000/.test(err.message));
  assert.equal(ai.asked.length, 3);
});

test('voiceUnits: an AI that is down is not asked three times', async () => {
  let n = 0;
  const call = async () => { n += 1; throw Object.assign(new Error('down'), { code: 'ai_down' }); };
  await assert.rejects(voiceUnits(scriptLines(pkg('Ye sach hai.')), { call }), { code: 'ai_down' });
  assert.equal(n, 1);
});

test('voiceUnits: over 300 UTF-8 bytes is refused and names the sentence', async () => {
  const { call } = fakeCall({ dev: () => 'क'.repeat(40) });
  await assert.rejects(voiceUnits(scriptLines(pkg('Ek do teen.')), { call }), (err) => err.code === 'riso_sentence_too_long' && /Ek do teen\./.test(err.message));
});

test('voiceUnits: two sentences that fit alone but not together stay two units', async () => {
  const { call } = fakeCall({ dev: () => 'क'.repeat(90) });
  const units = await voiceUnits(scriptLines(pkg('Nahi. Haan.')), { call });
  assert.equal(units.length, 2);
  for (const u of units) assert.ok(Buffer.byteLength(u.text) <= 300);
});
