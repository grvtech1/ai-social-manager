// Tests for vocab-check.js, segment-units.js, and transliterate.js (Wave H2, 24 Oct 2026).
// Fakes the LLM call; never calls the real AI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkVocab } from '../src/voice/vocab-check.js';
import { segmentUnits } from '../src/voice/segment-units.js';
import { transliterate } from '../src/voice/transliterate.js';

// ─── vocab-check ────────────────────────────────────────────────────────────

test('checkVocab: all characters in vocab → ok=true, missing=[]', () => {
  // ASCII chars are in the vocab; simple Devanagari letters expected to be there too.
  const { ok, missing } = checkVocab('hello 123');
  assert.ok(ok);
  assert.deepEqual(missing, []);
});

test('checkVocab: space and punctuation are in the vocab', () => {
  const { ok } = checkVocab('. , ! ?');
  assert.ok(ok);
});

test('checkVocab: a character not in the vocab → ok=false, missing lists it', () => {
  // ÷ (division sign U+00F7) is not in the IndicF5 vocab
  const { ok, missing } = checkVocab('AB÷CD');
  assert.equal(ok, false);
  assert.ok(missing.includes('÷'), `expected ÷ in missing: ${JSON.stringify(missing)}`);
});

test('checkVocab: nukta decomposition — क़ (U+0958) decomposes to क + ़ and passes', () => {
  // U+0958 = क़; after NFD decomposition it becomes क (in vocab) + ़ (combining nukta, also in vocab)
  const text = 'क़'; // क़ precomposed
  const { ok, missing } = checkVocab(text);
  assert.ok(ok, `Expected ok for nukta-decomposed text; missing: ${JSON.stringify(missing)}`);
});

test('checkVocab: empty string is ok', () => {
  const { ok, missing } = checkVocab('');
  assert.ok(ok);
  assert.deepEqual(missing, []);
});

// ─── segment-units ──────────────────────────────────────────────────────────

test('segmentUnits: three short scenes → three units, each with an id and the scene text', () => {
  const scenes = [
    { id: 'hook', narration: 'Ye video AI ke baare mein hai.' },
    { id: 's1', narration: 'Pehli baat yeh hai. Aur doosri baat bhi hai.' },
    { id: 's2', narration: 'Teesri baat yahan hai.' },
  ];
  const units = segmentUnits(scenes);
  assert.ok(Array.isArray(units), 'returns array');
  assert.ok(units.length >= scenes.length, 'at least one unit per scene');
  for (const u of units) {
    assert.ok(typeof u.id === 'string' && u.id.length > 0, 'unit has id');
    assert.ok(typeof u.text === 'string' && u.text.length > 0, 'unit has text');
    assert.ok(typeof u.sceneId === 'string', 'unit has sceneId');
  }
});

test('segmentUnits: a long scene with 4 sentences → splits into two units', () => {
  const scenes = [
    {
      id: 's1',
      narration: 'Pehla sentence. Doosra sentence. Teesra sentence. Chautha sentence.',
    },
  ];
  const units = segmentUnits(scenes);
  // 4 sentences → should produce 2 units of 2 sentences each
  assert.ok(units.length >= 2, `expected ≥2 units for 4 sentences, got ${units.length}`);
});

test('segmentUnits: each unit id is unique', () => {
  const scenes = [
    { id: 'hook', narration: 'A. B. C. D.' },
    { id: 's1', narration: 'E. F. G. H.' },
  ];
  const units = segmentUnits(scenes);
  const ids = units.map((u) => u.id);
  assert.equal(new Set(ids).size, ids.length, 'all unit ids are unique');
});

test('segmentUnits: empty scenes array → empty array', () => {
  assert.deepEqual(segmentUnits([]), []);
});

test('segmentUnits: text with no trailing punctuation → included as last sentence', () => {
  // "Kal aayenge" ends without punctuation — should still be a unit
  const scenes = [{ id: 's1', narration: 'Aaj mausam acha hai. Kal aayenge' }];
  const units = segmentUnits(scenes);
  assert.ok(units.length > 0);
  // Last unit should contain the un-terminated text
  const combined = units.map((u) => u.text).join(' ');
  assert.ok(combined.includes('Kal aayenge'), 'tail text without punctuation is included');
});

test('segmentUnits: narration with no punctuation at all → treated as one sentence', () => {
  const scenes = [{ id: 's1', narration: 'Ek baat batao mujhe' }];
  const units = segmentUnits(scenes);
  assert.equal(units.length, 1);
  assert.equal(units[0].text, 'Ek baat batao mujhe');
});

test('segmentUnits: scene with undefined narration → gracefully skipped (covers narration ?? \'\' FALSE branch)', () => {
  const scenes = [
    { id: 's1', narration: undefined },  // undefined → treated as '' → no sentences → skipped
    { id: 's2', narration: 'Real narration.' },
  ];
  const units = segmentUnits(scenes);
  assert.equal(units.length, 1, 'scene with undefined narration produces no units');
  assert.equal(units[0].sceneId, 's2');
});

// ─── transliterate ──────────────────────────────────────────────────────────

function fakeCall(responseUnits) {
  return async () => ({ data: { units: responseUnits } });
}

// A two-scene script: each scene has simple Roman narration that maps 1:1 to Devanagari tokens.
const SCENES_EN = [
  { id: 'hook', narration: 'AI kya hai.' },
  { id: 's1', narration: 'Ek tool hai.' },
];
// Matching LLM response (dev/rom pairs per word, one unit per scene, ASCII only for simplicity)
const GOOD_RESPONSE = [
  {
    id: 'u01',
    sceneId: 'hook',
    tokens: [
      { dev: 'AI', rom: 'AI' },
      { dev: 'kya', rom: 'kya' },
      { dev: 'hai.', rom: 'hai.' },
    ],
  },
  {
    id: 'u02',
    sceneId: 's1',
    tokens: [
      { dev: 'Ek', rom: 'Ek' },
      { dev: 'tool', rom: 'tool' },
      { dev: 'hai.', rom: 'hai.' },
    ],
  },
];

test('transliterate: happy path — returns units with ids, sceneId, tokens', async () => {
  const units = segmentUnits(SCENES_EN);
  const result = await transliterate(units, SCENES_EN, { call: fakeCall(GOOD_RESPONSE) });
  assert.ok(Array.isArray(result), 'returns array');
  assert.equal(result.length, 2);
  for (const u of result) {
    assert.ok(typeof u.id === 'string');
    assert.ok(typeof u.sceneId === 'string');
    assert.ok(Array.isArray(u.tokens));
    for (const t of u.tokens) {
      assert.ok(typeof t.dev === 'string');
      assert.ok(typeof t.rom === 'string');
    }
  }
});

test('transliterate: voice reference and transcript are NOT sent to the AI', async () => {
  let capturedPrompt = null;
  const call = async ({ user }) => {
    capturedPrompt = user;
    return { data: { units: GOOD_RESPONSE } };
  };
  const units = segmentUnits(SCENES_EN);
  await transliterate(units, SCENES_EN, {
    call,
    voiceRefText: 'secret ref transcript',
    voiceRefPath: '/private/ref.wav',
  });
  assert.ok(!capturedPrompt.includes('secret ref transcript'), 'ref transcript must not appear in prompt');
  assert.ok(!capturedPrompt.includes('/private/ref.wav'), 'ref path must not appear in prompt');
});

test('transliterate: Roman tokens must match the scene narration words in order', async () => {
  const badResponse = [
    {
      id: 'u01',
      sceneId: 'hook',
      tokens: [
        { dev: 'kuch', rom: 'kuch' },   // wrong word — not in the narration
        { dev: 'aur', rom: 'aur' },
        { dev: 'baat', rom: 'baat' },
      ],
    },
    ...GOOD_RESPONSE.slice(1),
  ];
  const units = segmentUnits(SCENES_EN);
  await assert.rejects(
    () => transliterate(units, SCENES_EN, { call: fakeCall(badResponse) }),
    (err) => {
      assert.match(err.message, /word.*mismatch|roman.*mismatch|script.*changed/i);
      return true;
    },
  );
});

test('transliterate: a character not in the vocab → throws with unit id', async () => {
  const badCharsResponse = [
    {
      id: 'u01',
      sceneId: 'hook',
      tokens: [
        { dev: 'AI÷', rom: 'AI' },  // ÷ (U+00F7) not in vocab
        { dev: 'kya', rom: 'kya' },
        { dev: 'hai.', rom: 'hai.' },
      ],
    },
    ...GOOD_RESPONSE.slice(1),
  ];
  const units = segmentUnits(SCENES_EN);
  await assert.rejects(
    () => transliterate(units, SCENES_EN, { call: fakeCall(badCharsResponse) }),
    (err) => {
      assert.match(err.message, /vocab|u01/i);
      return true;
    },
  );
});

test('transliterate: token count mismatch from LLM → throws with unit id', async () => {
  const tooFew = [
    {
      id: 'u01',
      sceneId: 'hook',
      tokens: [
        { dev: 'AI', rom: 'AI' },
        // missing 'kya' and 'hai.' — only 1 word instead of 3
      ],
    },
    ...GOOD_RESPONSE.slice(1),
  ];
  const units = segmentUnits(SCENES_EN);
  await assert.rejects(
    () => transliterate(units, SCENES_EN, { call: fakeCall(tooFew) }),
    (err) => {
      assert.match(err.message, /word.*mismatch|token.*mismatch|script.*changed/i);
      return true;
    },
  );
});

test('transliterate: Devanagari text with standard Hindi characters passes vocab check', async () => {
  const hindiScenes = [
    { id: 's1', narration: 'Namaste duniya.' },
  ];
  // Devanagari tokens for Hindi — use chars that should be in the official vocab
  const hindiUnits = segmentUnits(hindiScenes);
  const hindiResponse = [
    {
      id: hindiUnits[0].id,
      sceneId: 's1',
      tokens: [
        { dev: 'नमस्ते', rom: 'Namaste' },
        { dev: 'दुनिया।', rom: 'duniya.' },
      ],
    },
  ];
  // Should not throw (नमस्ते and दुनिया contain chars expected in the vocab)
  const result = await transliterate(hindiUnits, hindiScenes, { call: fakeCall(hindiResponse) });
  assert.equal(result.length, 1);
});

// ── Order and coverage: the AI cannot repeat, drop or reorder narration units ────

test('transliterate: a unit sent twice with another left out (same count) is refused', async () => {
  const units = segmentUnits(SCENES_EN);
  const twice = [GOOD_RESPONSE[0], GOOD_RESPONSE[0]];
  await assert.rejects(
    () => transliterate(units, SCENES_EN, { call: fakeCall(twice) }),
    (err) => err.code === 'transliterate_duplicate' && /u01/.test(err.message),
  );
});

test('transliterate: units returned in reverse order come back in the script order', async () => {
  const units = segmentUnits(SCENES_EN);
  const reversed = [GOOD_RESPONSE[1], GOOD_RESPONSE[0]];
  const result = await transliterate(units, SCENES_EN, { call: fakeCall(reversed) });
  assert.deepEqual(result.map((u) => u.id), units.map((u) => u.id));
  assert.deepEqual(result.map((u) => u.tokens[0].rom), ['AI', 'Ek']);
});

// ── Fix 7: each unit is checked against its own words, not the whole scene ────

test('transliterate: a scene split into multiple units passes when each unit tokens match unit words (Fix 7)', async () => {
  // A scene with 4 sentences → segmentUnits yields 2 units (MAX_SENTENCES = 3).
  // Bug: the check used sceneWords (all 8 words from the whole scene) for every unit,
  // so unit-1's 6-word tokens and unit-2's 2-word tokens both mismatch the 8-word expectation.
  // Fix: each unit is checked against narrationWords(unit.text).
  const scene = { id: 's1', narration: 'One two. Three four. Five six. Seven eight.' };
  const units = segmentUnits([scene]);
  assert.ok(units.length >= 2, `expected ≥2 units, got ${units.length}`);

  // Build token pairs that exactly match each unit's own words (not the full scene).
  const makeTokens = (text) =>
    text.split(/\s+/).filter(Boolean).map((w) => ({ dev: w, rom: w }));
  const response = units.map((u) => ({
    id: u.id,
    sceneId: u.sceneId,
    tokens: makeTokens(u.text),
  }));

  // With the fix this must not throw.
  const result = await transliterate(units, [scene], { call: fakeCall(response) });
  assert.equal(result.length, units.length, 'one result per unit');
});
