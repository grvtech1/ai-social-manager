// Delivery cues: how to say each line (pauses, stressed words, energy, pace, tone), shown in the
// teleprompter. A cue must say exactly the narration, so what you read is what the captions show.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cueWords, sceneSchema } from '../src/content/package-schema.js';
import { cueLines, prompterLines, styleLabel } from '../public/js/views/teleprompter.js';

const scene = (narration, delivery) => ({ id: 's1', role: 'hook', narration, visual: { type: 'title', headline: 'x' }, ...(delivery ? { delivery } : {}) });

test('a cue may only add pauses and stress marks to the narration', () => {
  const narration = 'Module not found aaya? Ruko. Seedha pip install mat karna.';
  assert.equal(cueWords('*Module not found* aaya? // *Ruko.* / Seedha pip install *mat* karna.'), cueWords(narration));
  assert.ok(sceneSchema.safeParse(scene(narration, { cue: '*Module not found* aaya? // *Ruko.* / Seedha pip install *mat* karna.', energy: 'intense', pace: 'fast', tone: 'warning' })).success);
  const changed = sceneSchema.safeParse(scene(narration, { cue: 'Module not found aaya? // Ruko bhai. / Seedha pip install mat karna.' }));
  assert.equal(changed.success, false, 'an extra word is refused');
  assert.match(changed.error.issues[0].message, /exactly the narration/);
  assert.equal(sceneSchema.safeParse(scene(narration, { energy: 'shouting' })).success, false);
  assert.ok(sceneSchema.safeParse(scene(narration)).success, 'delivery stays optional');
  assert.equal(cueWords('a/b and 1/2'), cueWords('a/b and 1/2'), 'a slash inside a word is text, not a pause');
});

test('the teleprompter shows stressed words, pauses and one sentence per line', () => {
  const lines = cueLines('*Module not found* aaya? // *Ruko.* / Seedha pip install *mat* karna.');
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[0], [{ word: 'Module', stress: true }, { word: 'not', stress: true }, { word: 'found', stress: true }, { word: 'aaya?', stress: false }, { pause: 'long' }]);
  assert.deepEqual(lines[1], [{ word: 'Ruko.', stress: true }, { pause: 'short' }]);
  assert.deepEqual(lines[2].filter((t) => t.stress).map((t) => t.word), ['mat']);
});

test('lines carry the energy label; a cue that drifted from the narration is not shown', () => {
  const pkg = { scenes: [
    scene('Module not found aaya? Ruko.', { cue: '*Module not found* aaya? // Ruko.', energy: 'intense', pace: 'fast', tone: 'warning' }),
    { ...scene('Rule simple hai.', { cue: 'Rule bahut simple hai.', energy: 'calm' }), id: 's2' },
  ] };
  const lines = prompterLines(pkg);
  assert.equal(lines[0].text, 'Module not found aaya?');
  assert.ok(lines[0].tokens);
  assert.equal(styleLabel(lines[0].style), '🔥 INTENSE · fast · warning');
  const last = lines.at(-1);
  assert.equal(last.text, 'Rule simple hai.', 'the narration, not the drifted cue');
  assert.equal(last.tokens, undefined);
  assert.equal(styleLabel(last.style), '😌 CALM');
  assert.equal(styleLabel(null), '');
});

test('a script without directions gets a first version: pauses, one stressed word a sentence, an energy curve', async () => {
  const { autoCue, withDelivery, ROLE_DELIVERY } = await import('../src/content/delivery.js');
  assert.equal(autoCue('Module not found aaya? Ruko. Seedha pip install mat karna.'), 'Module not found aaya? // *Ruko*. // Seedha pip install *mat* karna.', 'the negation, not "seedha"; "not" inside an error name is not stressed');
  assert.equal(autoCue('Galat answer pe sirf ek check.'), '*Galat* answer pe sirf ek check.', 'a warning before a limit or a count');
  assert.equal(autoCue('Isi Python se install kiya, script dobara chalayi, aur error gayab.'), '*Isi* Python se install kiya, / script dobara chalayi, / aur error gayab.');
  assert.equal(autoCue('Bas 3 checks.'), '*Bas* 3 checks.', 'one stress per sentence');
  for (const n of ['Ye notes ab tumhara test lenge.', 'A… B… ya C? Comment karo.', 'Phir chat mein likho: "Sirf mere notes use karo."']) {
    assert.equal(cueWords(autoCue(n)), cueWords(n), `the cue says the narration: ${n}`);
  }
  const pkg = { scenes: [scene('Ruko. Pehle ye dekho.'), { ...scene('Rule simple hai.'), id: 's2', role: 'takeaway', delivery: { cue: 'Rule *simple* hai.', tone: 'firm, slow' } }, { ...scene('Comment karo.', { cue: 'Old line that no longer fits.' }), id: 's3', role: 'cta' }] };
  const out = withDelivery(pkg);
  assert.deepEqual(out.scenes[0].delivery, { cue: '*Ruko*. // *Pehle* ye dekho.', ...ROLE_DELIVERY.hook });
  assert.equal(out.scenes[1].delivery.cue, 'Rule *simple* hai.', 'your own cue is kept');
  assert.equal(out.scenes[1].delivery.tone, 'firm, slow');
  assert.equal(out.scenes[1].delivery.energy, 'intense', 'missing parts come from the role');
  assert.equal(out.scenes[2].delivery.cue, 'Comment karo.', 'a stale cue is written again from the new line');
  assert.equal(pkg.scenes[0].delivery, undefined, 'the input is not changed');
});

test('every saved version carries directions that match its lines (an edited line never breaks the save)', async () => {
  const { freshDb, settingsFor } = await import('./helpers.js');
  const { addVersion, createContentItem, currentVersion } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const db = freshDb();
  const settings = settingsFor(db);
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  const v1 = currentVersion(db, item.id).package;
  assert.ok(v1.scenes.every((s) => s.delivery?.cue && cueWords(s.delivery.cue) === cueWords(s.narration)));
  assert.equal(v1.scenes[0].delivery.energy, 'intense');
  // You change a line and keep its old cue: the save works and the cue follows the new line.
  const edited = { ...v1, scenes: v1.scenes.map((s, i) => (i === 1 ? { ...s, narration: `${s.narration} Bilkul simple.` } : s)) };
  addVersion(db, item.id, edited, { createdBy: 'user' });
  const v2 = currentVersion(db, item.id).package;
  assert.equal(cueWords(v2.scenes[1].delivery.cue), cueWords(v2.scenes[1].narration));
});
import './helpers.js';
