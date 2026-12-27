// UI3, "Use my own file": which files may go on a line, what they may be called, and what is sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { clipsBody, filesFor, filesOf, firstName, namesFor, packageWith, problemOf, routeOf, sceneOf, secondsOf } from '../public/v5/features/make/line-file.model.js';

const asset = (id, kind, extra = {}) => ({ id, kind, original_name: `${id}.bin`, url: `/files/uploads/${id}.bin`, origin: 'own', created_at: '2026-01-02T03:04:05Z', ...extra });
const files = filesOf([
  asset('a_rec', 'screen_recording'), asset('a_stock', 'stock_video'), asset('a_ai', 'ai_video'), asset('a_shot', 'screenshot'),
  asset('a_pic', 'image'), asset('a_gen', 'generated_image'), asset('a_music', 'music'), asset('a_voice', 'voice_ref'),
]);
const file = (id) => files.find((f) => f.id === id);
const presenter = { scenes: [
  { id: 's1', role: 'hook', clip: 'visual', visualType: 'title' }, { id: 's2', role: 'point', clip: 'ai', visualType: 'bullets' },
  { id: 's3', role: 'demo', clip: 'visual', visualType: 'flow' }, { id: 's4', role: 'point', clip: 'media', visualType: 'media' },
] };
const scene = (id) => sceneOf(presenter, id);

test('only pictures and clips are offered, never music or a voice', () => {
  assert.deepEqual(files.map((f) => f.id), ['a_rec', 'a_stock', 'a_ai', 'a_shot', 'a_pic', 'a_gen']);
});

test('an address that is not this app file store is not shown', () => {
  assert.equal(filesOf([asset('a_x', 'screenshot', { url: 'https://example.com/a.png' })])[0].url, null);
});

test('a demo line takes real recordings and screenshots only', () => {
  assert.deepEqual(filesFor(files, scene('s3')).map((f) => f.id), ['a_rec', 'a_shot']);
});

test('the first line takes no AI file and no stock clip', () => {
  assert.deepEqual(filesFor(files, scene('s1')).map((f) => f.id), ['a_rec', 'a_shot', 'a_pic']);
});

test('a video goes in by the clips call, a picture or a line with his media through the script', () => {
  assert.equal(routeOf(scene('s2'), file('a_rec')), 'clips');
  assert.equal(routeOf(scene('s2'), file('a_shot')), 'package');
  assert.equal(routeOf(scene('s4'), file('a_rec')), 'package');
});

test('a file made with AI is only ever called AI-generated, and a stock clip an illustration', () => {
  assert.deepEqual([...namesFor(scene('s2'), file('a_gen'))], ['AI-generated illustration']);
  assert.deepEqual([...namesFor(scene('s4'), file('a_ai'))], ['AI-generated illustration']);
  assert.deepEqual([...namesFor(scene('s4'), file('a_stock'))], ['Illustration']);
  assert.equal(namesFor(scene('s2'), file('a_rec')).length, 0, 'the clips way names it by itself');
});

test('a plain picture has no name until he says one', () => {
  assert.equal(firstName(scene('s2'), file('a_pic')), '');
  assert.equal(firstName(scene('s2'), file('a_shot')), 'Real screenshot');
  assert.match(problemOf({ scene: scene('s2'), file: file('a_pic'), name: '', start: '', end: '' }), /what the file is/);
});

test('seconds: empty is not set, a comma reads as a point, words and minus are refused', () => {
  assert.equal(secondsOf(''), null);
  assert.equal(secondsOf(' 2,5 '), 2.5);
  for (const bad of ['soon', '-1', '1e9', '4000']) assert.ok(Number.isNaN(secondsOf(bad)), bad);
});

test('the end must come after the start and lie inside the file', () => {
  const at = (start, end) => problemOf({ scene: scene('s2'), file: file('a_rec'), name: '', start, end }, 10);
  assert.equal(at('', ''), '');
  assert.equal(at('1', '9'), '');
  assert.match(at('5', '4'), /after the start/);
  assert.match(at('', '12'), /only 10 seconds/);
  assert.match(at('10', ''), /only 10 seconds/);
});

test('the clips call carries only what he set', () => {
  const form = { scene: scene('s2'), file: file('a_rec'), start: '2', end: '' };
  assert.deepEqual(clipsBody(form, 'v_1'), { sceneId: 's2', kind: 'recording', assetId: 'a_rec', versionId: 'v_1', clipStart: 2 });
});

test('through the script: the line shows his media, the clip it played goes, and the first script is untouched', () => {
  const pkg = { scenes: [{ id: 's2', narration: 'Two.', visual: { type: 'bullets' }, broll: { kind: 'ai', assetId: 'old' } }], disclosures: {}, platforms: { instagram: {} } };
  const before = JSON.stringify(pkg);
  const next = packageWith(pkg, { scene: scene('s2'), file: file('a_pic'), name: 'Illustration', fit: 'speed', start: '', end: '' });
  assert.deepEqual(next.scenes[0], { id: 's2', narration: 'Two.', visual: { type: 'media', assetId: 'a_pic', label: 'Illustration' } });
  assert.equal(JSON.stringify(pkg), before);
  assert.equal(next.disclosures.aiGeneratedVisuals, undefined);
});

test('an AI name sets the flags the platforms need', () => {
  const pkg = { scenes: [{ id: 's2', visual: { type: 'bullets' } }], disclosures: { aiGeneratedVisuals: false }, platforms: { instagram: { isAiGenerated: false } } };
  const next = packageWith(pkg, { scene: scene('s2'), file: file('a_gen'), name: 'AI-generated illustration', fit: 'speed', start: '', end: '' });
  assert.equal(next.disclosures.aiGeneratedVisuals, true);
  assert.equal(next.platforms.instagram.isAiGenerated, true);
});

test('a recording through the script keeps what he chose for a longer one, its start and its end', () => {
  const pkg = { scenes: [{ id: 's4', visual: { type: 'media', assetId: 'old', label: 'Real screenshot', caption: 'My caption' } }], disclosures: {}, platforms: {} };
  const next = packageWith(pkg, { scene: scene('s4'), file: file('a_rec'), name: 'Real screen recording', fit: 'trim', start: '1', end: '6' });
  assert.deepEqual(next.scenes[0].visual, { type: 'media', assetId: 'a_rec', label: 'Real screen recording', caption: 'My caption', fit: 'trim', clipStart: 1, clipEnd: 6 });
});

test('the day of a file is his own day, not the day in London', () => {
  process.env.TZ = 'Asia/Kolkata';
  const [file] = filesOf([{ id: 'a1', kind: 'screenshot', original_name: 'a.png', url: '/files/a.png', created_at: '2026-01-01T20:00:00.000Z' }]);
  assert.match(file.day, /^2 Jan/);
});
