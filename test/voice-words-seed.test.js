// W0.3 step 5: the seed builder (outside reels -> a file in the data folder), the importer (checks every spelling, drops the
// unclear ones), and the generic golden fixture. Tests 19 and 20 of the investigation's 4.4.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/voice-words-seed.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { freshDb } from './helpers.js';
import { paths } from '../src/config.js';
import { buildSeed, seedOutPath } from '../src/voice/seed-build.js';
import { importSeed } from '../src/voice/dictionary-seed.js';
import { resolveUnits, saveWords, wordKey } from '../src/voice/dictionary.js';
import { spellUnits } from '../src/voice/word-step.js';

const GOLDEN = JSON.parse(fs.readFileSync(new URL('./fixtures/voice-golden.json', import.meta.url), 'utf8'));
const scratch = (name) => { const d = path.join(paths.data, `seed-${name}-${process.pid}-${Date.now()}`); fs.mkdirSync(d, { recursive: true }); return d; };
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

/** Two made-up reels with generic words: the Roman script lines and the Hindi-letters units that voiced them. */
function fakeReels() {
  const root = scratch('reels');
  const reel = (name, lines, units) => {
    write(path.join(root, name, 'research', 'script_v1.md'), `# a title\n\n${lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}\n`);
    write(path.join(root, name, 'voice', 'job-inputs', 'units_v1.json'), JSON.stringify({ units }));
  };
  reel('r1', ['Kya hai ki', 'Saath ki nahi', 'Yeh ek line extra'], [
    { id: 'u01', text: 'क्या है कि।', lines: [1] },
    { id: 'u02', text: 'साथ की नहीं', lines: [2] },
    { id: 'u02b', text: 'ग़लत ग़लत ग़लत', lines: [2] }, // an alternative take: skipped
    { id: 'u03', text: 'ये एक', lines: [3] }, // a different word count: skipped
  ]);
  reel('r2', ['Kya hai ki', 'Saath ki', 'Ok ki', 'Ki aur'], [
    { id: 'u01', text: 'क्या है कि', lines: [1] },
    { id: 'u02', text: 'साठ की', lines: [2] },
    { id: 'u03', text: '中 की', lines: [3] },
    { id: 'u04', text: 'कि और', lines: [4] },
  ]);
  return root;
}
const treeHash = (dir) => crypto.createHash('sha256').update(fs.readdirSync(dir, { recursive: true }).sort().map((f) => {
  const p = path.join(dir, f);
  return `${f}:${fs.statSync(p).isFile() ? fs.readFileSync(p, 'utf8') : ''}`;
}).join('|')).digest('hex');

test('the builder pairs the words of a script line with its units when the word counts match, and leaves the reels as they were', () => {
  const root = fakeReels();
  const before = treeHash(root);
  const seed = buildSeed(root);
  assert.equal(treeHash(root), before, 'read only');
  const dev = (rom) => Object.fromEntries(seed.pairs.find((p) => p.rom === rom)?.devs ?? []);
  assert.deepEqual(dev('kya'), { 'क्या': 2 });
  assert.deepEqual(dev('ki'), { 'की': 3, 'कि': 3 }, 'danda marks are removed; both spellings are counted');
  assert.deepEqual(dev('saath'), { 'साथ': 1, 'साठ': 1 });
  assert.equal(seed.pairs.find((p) => p.rom === 'extra'), undefined, 'a line whose word count differs is not paired');
  assert.ok(!seed.pairs.some((p) => p.devs.some(([d]) => d.includes('ग़लत'))), 'an alternative take is skipped');
  assert.ok(seed.stats.linesTried >= 6 && seed.stats.linesAligned >= 5);
  assert.deepEqual(Object.keys(seed).sort(), ['pairs', 'stats'], 'only the pairs and counts: no script text');
});

test('the seed is written only inside the data folder', () => {
  assert.equal(seedOutPath(), path.join(paths.data, 'voice-dictionary-seed.json'));
  assert.equal(seedOutPath(path.join(paths.data, 'x', 'seed.json')), path.join(paths.data, 'x', 'seed.json'));
  assert.throws(() => seedOutPath(path.join(path.dirname(paths.data), 'elsewhere.json')), /data folder/i);
  assert.throws(() => seedOutPath('../../elsewhere.json'), /data folder/i);
});

test('the importer keeps the majority spelling (80% or more), drops the unclear keys and lists them, and refuses letters outside the vocab', () => {
  const root = fakeReels();
  const file = path.join(scratch('out'), 'seed.json');
  fs.writeFileSync(file, JSON.stringify(buildSeed(root)));
  const db = freshDb('vw-seed');
  const out = importSeed(db, file);
  const dev = (k) => db.get('SELECT dev, source, status, engine FROM voice_words WHERE rom_key = ?', k);
  assert.deepEqual({ ...dev('kya') }, { dev: 'क्या', source: 'seed', status: 'confirmed', engine: 'any' });
  assert.equal(dev('ki'), null, 'three and three is no 80% majority: it is dropped, not picked');
  assert.equal(dev('saath'), null);
  assert.deepEqual(out.dropped.map((d) => d.key).sort(), ['ki', 'saath']);
  assert.deepEqual(out.invalid.map((d) => d.key), ['ok'], 'a spelling with a letter the voice lacks');
  assert.equal(dev('ok'), null);
  assert.equal(out.imported, db.get('SELECT COUNT(*) AS n FROM voice_words').n);
});

test('importer: ki at 4 of 6 and saath at 1 of 2 are dropped; a 5-of-6 key is kept', () => {
  const file = path.join(scratch('out'), 'seed.json');
  fs.writeFileSync(file, JSON.stringify({ pairs: [
    { rom: 'ki', devs: [['की', 4], ['कि', 2]] },
    { rom: 'saath', devs: [['साथ', 1], ['साठ', 1]] },
    { rom: 'hai', devs: [['है', 5], ['हैं', 1]] },
    { rom: 'kya', devs: [['क्या', 2]] },
    { rom: 'bad', devs: [['中', 3]] },
  ] }));
  const db = freshDb('vw-seed');
  const out = importSeed(db, file);
  assert.deepEqual(out.dropped.map((d) => d.key).sort(), ['ki', 'saath']);
  assert.deepEqual(out.invalid.map((d) => d.key), ['bad']);
  assert.deepEqual(out.invalid[0].missing, ['中']);
  assert.equal(out.imported, 2);
  assert.deepEqual(db.all('SELECT rom_key FROM voice_words ORDER BY rom_key').map((r) => r.rom_key), ['hai', 'kya']);
});

test('importer: a second import changes nothing, and a spelling he saved is never overwritten', () => {
  const file = path.join(scratch('out'), 'seed.json');
  fs.writeFileSync(file, JSON.stringify({ pairs: [{ rom: 'hai', devs: [['है', 5]] }, { rom: 'kya', devs: [['क्या', 3]] }] }));
  const db = freshDb('vw-seed');
  saveWords(db, [{ word: 'hai', dev: 'हय' }], 'owner');
  assert.equal(importSeed(db, file).imported, 1, 'only kya is new');
  assert.equal(importSeed(db, file).imported, 0);
  assert.equal(db.get("SELECT dev FROM voice_words WHERE rom_key = 'hai'").dev, 'हय');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM voice_words').n, 2);
});

test('importer: no file is no import; a damaged file is a plain error', () => {
  const db = freshDb('vw-seed');
  assert.deepEqual(importSeed(db, path.join(scratch('none'), 'missing.json')), { imported: 0, dropped: [], invalid: [], thin: [], numbers: [], missing: true });
  const file = path.join(scratch('out'), 'bad.json');
  fs.writeFileSync(file, '{ not json');
  assert.throws(() => importSeed(db, file), /seed file/i);
  fs.writeFileSync(file, JSON.stringify({ pairs: 'no' }));
  assert.throws(() => importSeed(db, file), /seed file/i);
});

test('a run imports the seed first (same file, no outside path), and a damaged seed does not stop it', async () => {
  const file = path.join(scratch('run'), 'seed.json');
  fs.writeFileSync(file, JSON.stringify({ pairs: [{ rom: 'hai', devs: [['है', 5]] }] }));
  const db = freshDb('vw-seed');
  const noCall = async () => { throw new Error('the provider was called'); };
  const units = [{ id: 'u01', sceneId: 's1', text: 'hai' }];
  assert.equal((await spellUnits(db, units, { engine: 'zonos', call: noCall, seedFile: file }))[0].tokens[0].dev, 'है');
  fs.writeFileSync(file, '{ not json');
  const warnings = [];
  const again = await spellUnits(db, units, { engine: 'zonos', call: noCall, seedFile: file, log: (m) => warnings.push(m) });
  assert.equal(again[0].tokens[0].dev, 'है', 'the words already in the table are still used');
  assert.ok(warnings.some((m) => /seed/i.test(m)), 'the damaged seed is reported in the log');
});

test('golden pairs: the generic fixture resolves to exactly the file', () => {
  const db = freshDb('vw-seed');
  saveWords(db, Object.entries(GOLDEN.words).map(([word, dev]) => ({ word, dev })), 'seed');
  const out = resolveUnits(db, GOLDEN.units, 'zonos');
  assert.deepEqual(out.unknown, []);
  assert.deepEqual(out.units, GOLDEN.expected);
});

test('golden file holds no private text: only the listed generic words, short, no brand, no number but the table', () => {
  const ALLOWED = new Set(['hai', 'hain', 'nahi', 'matlab', 'bhi', 'ki', 'ho', 'do', 'lo', 'kiya', 'banaya', 'chahiye', 'haan', 'aur', 'kya', 'ke', 'ko', 'se', 'par', 'toh']);
  assert.deepEqual(Object.keys(GOLDEN.words).sort(), [...ALLOWED].sort());
  for (const key of Object.keys(GOLDEN.words)) {
    assert.ok(key.length <= 12, key);
    assert.match(key, /^[a-z]+$/, 'no capital, digit or mark: no brand name');
  }
  const spoken = (t) => t.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()).filter(Boolean);
  for (const text of [...GOLDEN.units.map((u) => u.text), ...GOLDEN.expected.flatMap((u) => [u.text, ...u.tokens.map((t) => t.rom)])]) {
    for (const w of spoken(text)) assert.ok(ALLOWED.has(w) || w === '16', `${w} is not a generic word`);
  }
  const raw = fs.readFileSync(new URL('./fixtures/voice-golden.json', import.meta.url), 'utf8');
  assert.doesNotMatch(raw, /[A-Za-z]:[\\/]|\\\\|@|https?:/, 'no path, e-mail or link');
});

test('importer: a key seen only once is not imported (it goes to the provider); twice is enough', () => {
  const file = path.join(scratch('out'), 'seed.json');
  fs.writeFileSync(file, JSON.stringify({ pairs: [
    { rom: 'once', devs: [['वन्स', 1]] },
    { rom: 'twice', devs: [['ट्वाइस', 2]] },
    { rom: 'split', devs: [['स्प्लिट', 1], ['स्पलिट', 1]] },
  ] }));
  const db = freshDb('vw-seed');
  const out = importSeed(db, file);
  assert.deepEqual(db.all('SELECT rom_key FROM voice_words ORDER BY rom_key').map((r) => r.rom_key), ['twice']);
  assert.deepEqual(out.thin, ['once']);
  assert.equal(out.imported, 1);
  assert.deepEqual(out.dropped.map((d) => d.key), ['split'], 'two spellings still follow the majority rule');
});

test('numbers 0 to 100 come from the fixed table: the seed leaves them out, and a row for one never wins', () => {
  const file = path.join(scratch('out'), 'seed.json');
  fs.writeFileSync(file, JSON.stringify({ pairs: [
    { rom: '16', devs: [['सिक्सटीन', 9]] },
    { rom: '100', devs: [['हंड्रेड', 9]] },
    { rom: '101', devs: [['एक सौ एक', 3]] },
  ] }));
  const db = freshDb('vw-seed');
  const out = importSeed(db, file);
  assert.deepEqual(out.numbers, ['16', '100']);
  assert.deepEqual(db.all('SELECT rom_key FROM voice_words').map((r) => r.rom_key), ['101'], 'only a number outside the table can be a row');
  saveWords(db, [{ word: '16', dev: 'ग़लत' }, { word: '7', dev: 'ग़लत' }], 'owner');
  const got = resolveUnits(db, [{ id: 'u', text: '16 7 101' }], 'zonos').units[0].tokens.map((t) => t.dev);
  assert.deepEqual(got.slice(0, 2), ['सोलह', 'सात'], 'the table wins over any row');
  assert.equal(got[2], 'एक सौ एक');
});

test('the builder keys every pair the way the lookup does (symbols stay on the word), and leaves the table numbers out', () => {
  const root = scratch('reels2');
  write(path.join(root, 'r1', 'research', 'script_v1.md'), '1. Use C++ and 100% now\n2. Say 7 apk\n');
  write(path.join(root, 'r1', 'voice', 'job-inputs', 'units_v1.json'), JSON.stringify({ units: [
    { id: 'u01', text: 'यूज़ सी++ और 100% अभी', lines: [1] },
    { id: 'u02', text: 'कहो सात एपीके', lines: [2] },
  ] }));
  const seed = buildSeed(root);
  const keys = seed.pairs.map((p) => p.rom);
  assert.ok(keys.includes('c++') && keys.includes('100%'), keys.join(' '));
  assert.ok(!keys.includes('c'), 'the plus signs are not stripped from the key');
  assert.ok(!keys.includes('7'), 'a number from the table is no seed key');
  assert.ok(keys.includes('apk'));
  for (const k of keys) assert.equal(k, wordKey(k), 'a key is its own wordKey');
});

/** Make a link, or null when this machine does not allow it (the test is then skipped). */
function tryLink(make) {
  try { make(); return true; } catch (err) { if (['EPERM', 'EACCES', 'ENOSYS'].includes(err.code)) return false; throw err; }
}

test('the seed path is checked on real paths: a folder that is a link out of the data folder is refused', (t) => {
  const outside = path.join(path.dirname(paths.data), `seed-outside-${process.pid}`); // beside the data folder, not in it
  fs.mkdirSync(outside, { recursive: true });
  const link = path.join(scratch('linkhome'), 'jump');
  if (!tryLink(() => fs.symlinkSync(outside, link, 'junction'))) return t.skip('this machine does not allow folder links');
  try {
    assert.throws(() => seedOutPath(path.join(link, 'seed.json')), /data folder/i);
    assert.throws(() => seedOutPath(path.join(link, 'deeper', 'seed.json')), /data folder/i, 'also when the folder does not exist yet');
  } finally {
    fs.rmdirSync(link);
    fs.rmdirSync(outside);
  }
});

test('the seed path refuses an existing file that is a link or has another name for the same data', (t) => {
  const dir = scratch('files');
  const real = path.join(dir, 'real.json');
  fs.writeFileSync(real, '{}');
  const hard = path.join(dir, 'hard.json');
  fs.linkSync(real, hard);
  assert.throws(() => seedOutPath(hard), /link/i, 'a hard link (two names, one file)');
  assert.throws(() => seedOutPath(real), /link/i, 'and so is the first name');
  const lone = path.join(dir, 'lone.json');
  fs.writeFileSync(lone, '{}');
  assert.equal(seedOutPath(lone), lone, 'a plain file is fine');
  assert.equal(seedOutPath(path.join(dir, 'new.json')), path.join(dir, 'new.json'), 'a file that is not there yet is fine');
  const soft = path.join(dir, 'soft.json');
  if (!tryLink(() => fs.symlinkSync(lone, soft, 'file'))) return t.skip('this machine does not allow file links');
  assert.throws(() => seedOutPath(soft), /link/i);
});
