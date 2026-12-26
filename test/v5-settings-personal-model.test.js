// App v5 (UI3 Settings slice C2, personalization): the pure side of the group (the fixed lists, the upload checks, the requests, the readers of the app's
// answers, the sample request, the local media address, the brand memory summary and the error kinds). No DOM, no network, no real file, no real voice or photo.
// The accounting test lists the older screens' own controls and proves each one is reachable here, and that the limits are the app's own.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FIELDS } from '../public/v2/features/settings/settings-b.fields.js';
import { sniffMedia } from '../src/web/http.js';
import {
  SCOPE_IDS, CARD_IDS, CARD_SCOPE, partOf, scopeOf, uploadRule, extOf, sniff, checkFile, checkWords, TRANSCRIPT_MAX, refUploadRequest, refClearRequest, photoUploadRequest,
  photoUseRequest, photoClearRequest, assetIdOf, READ, sampleRequest, localMediaUrl, readAssets, readRef, readPhoto, readModel, readWindows, readRig, MEMORY_FIELDS, memorySummary, kindOf,
} from '../public/v5/features/settings/personal.model.js';
import { personal as P } from '../public/v5/strings/en.personal.js';
import { resolveTarget, GROUP_IDS, LIVE_GROUPS, GROUPS } from '../public/v5/features/settings/settings.model.js';
import { settings as W } from '../public/v5/strings/en.settings.js';

const read = (file) => fs.readFileSync(path.resolve(import.meta.dirname, '..', file), 'utf8');
const bytes = (...parts) => Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));
const WAV = bytes('RIFF', [1, 0, 0, 0], 'WAVE', [0, 0, 0, 0]);
const MP3 = bytes('ID3', [3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const PNG = bytes([0x89], 'PNG', [13, 10, 26, 10, 0, 0, 0, 13]);
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0], [0, 16, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

test('the cards, their scopes and the labels are fixed lists, and every scope is one of the three plain labels', () => {
  assert.deepEqual(SCOPE_IDS, ['video', 'future', 'app']);
  assert.deepEqual(Object.keys(P.scopes), SCOPE_IDS);
  assert.deepEqual(Object.values(P.scopes), ['This video', 'New videos from now on', 'The whole app']);
  assert.deepEqual(CARD_IDS, ['sample', 'ref', 'photo', 'memory', 'machine', 'ready']);
  for (const { id, scope } of CARD_SCOPE) assert.ok(SCOPE_IDS.includes(scope), `${id} has one of the three labels`);
  assert.equal(scopeOf('ref'), 'future');
  assert.equal(scopeOf('machine'), 'app');
  assert.throws(() => { CARD_IDS.push('x'); }, TypeError);
});

test('a link names a card from the fixed list only: a prototype word, a path or a long string selects nothing', () => {
  for (const id of CARD_IDS) assert.equal(partOf(id), id);
  for (const odd of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', '../x', '%2e%2e', '', 'photo-save', 'ref-remove', 'confirm', 'x'.repeat(5000), ['ref'], null, undefined, 3, {}]) {
    assert.equal(partOf(odd), null, String(odd).slice(0, 20));
    assert.equal(scopeOf(odd), null);
  }
  for (const odd of ['__proto__', 'constructor', 'toString', 'both', null, 3]) assert.equal(uploadRule(odd), null);
});

test('accounting: every control of the older Voice, Presenter and Brand memory cards is reachable here, with the older limits', () => {
  const voiceView = read('public/v2/features/settings/voice.view.js');
  const brandView = read('public/v2/features/settings/brand.view.js');
  const reference = read('src/web/api-voice-ref.js');
  const assets = read('src/web/api-content.js');
  const older = [
    // [the older control, where it is reached here]
    ['voice: play a sample (POST /api/voices/kokoro/preview)', () => sampleRequest({ engine: 'kokoro', voice: 'af_heart', speed: 1.1 }).request.path === '/api/voices/kokoro/preview'],
    ['voice: the voice model status (GET /api/voices/kokoro)', () => READ.kokoro === '/api/voices/kokoro' && readModel({ modelReady: true }) === 'ready'],
    ['voice: the clip status (GET /api/settings/voice-ref)', () => READ.ref === '/api/settings/voice-ref'],
    ['voice: save the clip (POST /api/settings/voice-ref?filename&voice_consent&transcript)', () => refUploadRequest('.wav', 'words').path.startsWith('/api/settings/voice-ref?')],
    ['voice: remove the clip (DELETE /api/settings/voice-ref)', () => refClearRequest().method === 'DELETE'],
    ['voice: the Windows voices (GET /api/voices)', () => READ.windows === '/api/voices' && readWindows([{ name: 'A' }]).length === 1],
    ['brand: the presenter photo list (GET /api/assets)', () => READ.assets === '/api/assets'],
    ['brand: save the photo (POST /api/assets?kind=presenter_photo...)', () => photoUploadRequest('.png').path.includes('kind=presenter_photo')],
    ['brand: put the photo in use (PUT /api/settings presenter.photoAssetId)', () => photoUseRequest('ast_abc').body.presenter.photoAssetId === 'ast_abc'],
    ['brand: remove the photo (PUT /api/settings presenter.photoAssetId = "")', () => photoClearRequest().body.presenter.photoAssetId === ''],
    ['brand: the animated presenter status (GET /api/presenter/animated/status)', () => READ.rig === '/api/presenter/animated/status' && readRig({ configured: true }) === 'ready'],
  ];
  for (const [what, reached] of older) assert.ok(reached(), what);
  // the older cards' own calls are the ones named above (a call added there must be added here)
  for (const call of ["'/api/voices/kokoro/preview'", "'/api/settings/voice-ref'", "'/api/voices/kokoro'", "'/api/voices'"]) assert.ok(voiceView.includes(call), `the older voice card still calls ${call}`);
  for (const call of ["'/api/assets'", "'presenter_photo'", "'/api/presenter/animated/status'", 'photoAssetId']) assert.ok(brandView.includes(call), `the older presenter card still uses ${call}`);
  // the four brand memory fields of the older screen are the four lists shown here
  assert.deepEqual(FIELDS.brand.memory.map((d) => d.path), MEMORY_FIELDS.map((n) => `memory.${n}`));
  // the limits are the app's own
  assert.match(voiceView, /MAX_CLIP_BYTES = 30 \* 1024 \* 1024/);
  assert.match(reference, /MAX_BYTES = 30 \* 1024 \* 1024/);
  assert.equal(uploadRule('ref').max, 30 * 1024 * 1024);
  assert.match(reference, /TRANSCRIPT_MAX = 500/);
  assert.equal(TRANSCRIPT_MAX, 500);
  assert.match(reference, /ALLOWED_EXTS = new Set\(\['\.wav', '\.mp3'\]\)/);
  assert.deepEqual([...uploadRule('ref').exts], ['.wav', '.mp3']);
  const photo = assets.match(/presenter_photo: \{ exts: \[([^\]]*)\], max: ([\d.e]+) \}/);
  assert.ok(photo, 'the app lists the presenter photo kind');
  assert.deepEqual(photo[1].split(',').map((s) => s.trim().replaceAll("'", '')), [...uploadRule('photo').exts]);
  assert.equal(Number(photo[2]), uploadRule('photo').max);
  assert.match(brandView, /accept="\.png,\.jpg,\.jpeg"/);
  assert.match(voiceView, /accept="\.wav,\.mp3"/);
  // the theme is not an older Settings control: it lives in the older top bar, and the older Settings screens draw no theme card
  assert.ok(!/themeCard/.test(voiceView + brandView + read('public/v2/features/settings/settings-b.form.js')), 'no older Settings card draws a theme control');
});

test('the first-bytes test is the app\'s own: the same answer as sniffMedia for each kind of file and for a wrong one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v5-personal-'));
  try {
    const cases = [['wav', WAV], ['mp3', MP3], ['mp3', bytes([0xff, 0xfb, 0x90, 0x00], new Array(12).fill(0))], ['png', PNG], ['jpeg', JPEG], [null, bytes('hello world, text file')], [null, bytes('RIFF', [1, 0, 0, 0], 'AVI ', [0, 0, 0, 0])], [null, new Uint8Array(0)]];
    for (const [expected, head] of cases) {
      const file = path.join(dir, 'f.bin');
      fs.writeFileSync(file, Buffer.concat([Buffer.from(head), Buffer.alloc(Math.max(0, 16 - head.length))]));
      const server = sniffMedia(file);
      const here = sniff(Buffer.concat([Buffer.from(head), Buffer.alloc(Math.max(0, 16 - head.length))]));
      assert.equal(here, server, `same as the app for ${expected}`);
      assert.equal(here, expected);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.equal(sniff(null), null);
  assert.equal(sniff('RIFF'), null);
});

test('a file is checked before anything is sent: type, size, empty, the first bytes and no file, each with its own sentence key', () => {
  const ok = (kind, name, size, head) => checkFile(kind, { name, size, head });
  assert.deepEqual(ok('ref', 'My Clip.WAV', 1000, WAV), { ok: true, ext: '.wav' });
  assert.deepEqual(ok('ref', 'a.mp3', 1000, MP3), { ok: true, ext: '.mp3' });
  assert.deepEqual(ok('photo', 'me.PNG', 1000, PNG), { ok: true, ext: '.png' });
  assert.deepEqual(ok('photo', 'me.jpeg', 1000, JPEG), { ok: true, ext: '.jpeg' });
  assert.deepEqual(ok('photo', 'me.jpg', 1000, JPEG), { ok: true, ext: '.jpg' });
  assert.equal(ok('ref', 'a.txt', 10, WAV).kind, 'badType');
  assert.equal(ok('ref', 'a', 10, WAV).kind, 'badType');
  assert.equal(ok('ref', 'a.wav.exe', 10, WAV).kind, 'badType');
  assert.equal(ok('ref', 'a.png', 10, PNG).kind, 'badType', 'a photo is not a clip');
  assert.equal(ok('photo', 'a.wav', 10, WAV).kind, 'badType', 'a clip is not a photo');
  assert.equal(ok('ref', 'a.wav', 0, WAV).kind, 'empty');
  assert.equal(ok('ref', 'a.wav', NaN, WAV).kind, 'empty');
  assert.equal(ok('ref', 'a.wav', 30 * 1024 * 1024, WAV).ok, true, 'exactly the limit is fine');
  assert.equal(ok('ref', 'a.wav', 30 * 1024 * 1024 + 1, WAV).kind, 'refTooBig');
  assert.equal(ok('photo', 'a.png', 25_000_000, PNG).ok, true);
  assert.equal(ok('photo', 'a.png', 25_000_001, PNG).kind, 'photoTooBig');
  assert.equal(ok('ref', 'a.wav', 10, MP3).kind, 'badContent', 'a name that says wav over mp3 bytes');
  assert.equal(ok('ref', 'a.mp3', 10, WAV).kind, 'badContent');
  assert.equal(ok('photo', 'a.png', 10, JPEG).kind, 'badContent');
  assert.equal(ok('photo', 'a.jpg', 10, bytes('<svg onload=alert(1)>')).kind, 'badContent', 'a page named like a picture');
  assert.equal(ok('ref', 'a.wav', 10, undefined).kind, 'badContent');
  for (const odd of [null, undefined, {}, { name: '' }, { name: 5 }, 'a.wav']) assert.equal(checkFile('ref', odd).kind, 'noFile');
  assert.equal(checkFile('other', { name: 'a.wav', size: 1, head: WAV }).kind, 'noFile');
  for (const kind of ['noFile', 'badType', 'empty', 'refTooBig', 'photoTooBig', 'badContent', 'noWords', 'wordsLong', 'noConsent']) assert.ok(P.errors[kind], `a sentence for ${kind}`);
});

test('the words of the clip: trimmed, never empty, 500 characters at most', () => {
  assert.deepEqual(checkWords('  hello there  '), { ok: true, text: 'hello there' });
  assert.deepEqual(checkWords(''), { ok: false, kind: 'noWords' });
  assert.deepEqual(checkWords('   \n '), { ok: false, kind: 'noWords' });
  assert.deepEqual(checkWords(null), { ok: false, kind: 'noWords' });
  assert.equal(checkWords('a'.repeat(500)).ok, true);
  assert.deepEqual(checkWords('a'.repeat(501)), { ok: false, kind: 'wordsLong' });
  assert.equal(checkWords(` ${'a'.repeat(500)} `).ok, true, 'the spaces around do not count');
});

test('the upload requests carry a plain name made here, the consent flag and the words in the address; the file name never goes out', () => {
  const clip = refUploadRequest('.mp3', '  say this & that = more  ');
  assert.equal(clip.method, 'POST');
  const url = new URL(clip.path, 'http://example.test');
  assert.equal(url.pathname, '/api/settings/voice-ref');
  assert.equal(url.searchParams.get('filename'), 'voice-reference.mp3');
  assert.equal(url.searchParams.get('voice_consent'), '1');
  assert.equal(url.searchParams.get('transcript'), 'say this & that = more', 'the words survive the address, trimmed');
  assert.equal([...url.searchParams.keys()].length, 3);
  assert.deepEqual(clip.headers, { 'Content-Type': 'audio/mpeg' });
  assert.equal(refUploadRequest('.png', 'x'), null);
  assert.equal(refUploadRequest('.wav', ''), null, 'no words, no request');
  assert.equal(refUploadRequest('.wav', 'a'.repeat(501)), null);
  assert.equal(refUploadRequest('__proto__', 'x'), null);
  const pic = photoUploadRequest('.jpg');
  const q = new URL(pic.path, 'http://example.test');
  assert.equal(q.pathname, '/api/assets');
  assert.deepEqual(Object.fromEntries(q.searchParams), { kind: 'presenter_photo', usage_rights: 'owned', voice_consent: '1', filename: 'presenter-photo.jpg' });
  assert.deepEqual(pic.headers, { 'Content-Type': 'image/jpeg' });
  assert.equal(photoUploadRequest('.wav'), null);
  assert.deepEqual(photoClearRequest(), { method: 'PUT', path: '/api/settings', body: { presenter: { photoAssetId: '' } } });
  assert.deepEqual(photoUseRequest('ast_0abc-1'), { method: 'PUT', path: '/api/settings', body: { presenter: { photoAssetId: 'ast_0abc-1' } } });
  for (const odd of ['', '../x', 'a b', 'a'.repeat(65), null, 3, '__proto__x/', 'a"b']) assert.equal(photoUseRequest(odd), null, String(odd));
  assert.equal(assetIdOf({ id: 'ast_1' }), 'ast_1');
  for (const odd of [null, {}, { id: 3 }, { id: '../x' }, { id: '' }, []]) assert.equal(assetIdOf(odd), null);
  assert.throws(() => { refClearRequest().path = 'x'; }, TypeError);
});

test('the sample is only asked for the built-in voice, with a speed from 0.7 to 1.4 and a voice name made of plain characters', () => {
  const ok = sampleRequest({ engine: 'kokoro', voice: 'af_heart', speed: '1.1' });
  assert.deepEqual(ok, { ok: true, request: { method: 'POST', path: '/api/voices/kokoro/preview', body: { voice: 'af_heart', speed: 1.1 } } });
  assert.equal(sampleRequest({ engine: 'kokoro', voice: 'af_heart', speed: 0.7 }).ok, true);
  assert.equal(sampleRequest({ engine: 'kokoro', voice: 'af_heart', speed: 1.4 }).ok, true);
  for (const engine of ['sapi', 'indicf5', '', undefined, '__proto__']) assert.equal(sampleRequest({ engine, voice: 'af_heart', speed: 1 }).kind, 'notThisVoice');
  for (const speed of [0.69, 1.41, '', ' ', 'fast', NaN, Infinity, undefined, null, '1e9', -1]) assert.equal(sampleRequest({ engine: 'kokoro', voice: 'af_heart', speed }).kind, 'badSpeed', String(speed));
  for (const voice of ['', undefined, null, 3, '../x', 'a b', 'a"b', 'x'.repeat(41), '<b>']) assert.equal(sampleRequest({ engine: 'kokoro', voice, speed: 1 }).kind, 'noVoice', String(voice));
  for (const kind of ['notThisVoice', 'badSpeed', 'noVoice']) assert.ok(P.sample[kind]);
});

test('a picture or a sound is shown only through the app\'s own /files/ address: another host, a scheme, a data address, a dot-dot or a hidden slash is refused', () => {
  assert.equal(localMediaUrl('/files/uploads/ast_1.png'), '/files/uploads/ast_1.png');
  assert.equal(localMediaUrl('/files/media/previews/kokoro_af_heart_110.wav'), '/files/media/previews/kokoro_af_heart_110.wav');
  assert.equal(localMediaUrl('/files/a%20b/c.png'), '/files/a%20b/c.png');
  for (const bad of ['https://example.test/x.png', '//example.test/files/x.png', 'data:image/png;base64,AAAA', 'javascript:alert(1)', '/files/../etc/x', '/files/%2e%2e/x', '/files/%2E%2E/x', '/files/a%2fb', '/files/a%5cb', '/files/a%00b', '/files/a\\b',
    '/files', '/files/', '/other/x.png', 'files/x.png', '/files/x.png?x=1', '/files/x.png#y', '/files/<img>', `/files/${'a'.repeat(700)}`, '/files/%E0%A4%A', '', null, undefined, 3, {}, ['/files/x']]) {
    assert.equal(localMediaUrl(bad), null, String(bad).slice(0, 40));
  }
});

test('the asset rows are read field by field: a path, a file name or any other field never comes through, and an odd url is dropped', () => {
  const rows = readAssets([
    { id: 'ast_1', kind: 'presenter_photo', url: '/files/uploads/ast_1.png', voice_consent: 1, path: 'C:/Users/someone/secret.png', original_name: 'face.png', meta_json: '{"x":1}' },
    { id: 'ast_2', kind: 'voice_ref', url: 'https://example.test/x', voice_consent: 0 },
    { id: 'ast_3', kind: 'voice_ref', url: null },
    { id: 4, kind: 'x' }, null, 'x', { kind: 'presenter_photo' },
  ]);
  assert.deepEqual(rows.map((r) => [r.id, r.kind, r.url, r.consent]), [['ast_1', 'presenter_photo', '/files/uploads/ast_1.png', 'given'], ['ast_2', 'voice_ref', null, 'none'], ['ast_3', 'voice_ref', null, 'unknown']]);
  assert.ok(!JSON.stringify(rows).includes('secret') && !JSON.stringify(rows).includes('face.png') && !JSON.stringify(rows).includes('meta'));
  assert.equal(readAssets(null), null);
  assert.equal(readAssets({ rows: [] }), null);
  assert.throws(() => { rows.push(1); }, TypeError);
});

test('the voice clip is "saved" only when the app said ready and named it; the consent comes from its own row; damage reads as not known', () => {
  const rows = readAssets([{ id: 'ast_ref1', kind: 'voice_ref', voice_consent: 1 }, { id: 'ast_ref2', kind: 'voice_ref', voice_consent: 0 }, { id: 'ast_ref3', kind: 'presenter_photo', voice_consent: 1 }]);
  const answer = (over = {}) => ({ ready: true, assetId: 'ast_ref1', name: 'secret-name.wav', createdAt: '2026-12-08T10:00:00Z', transcript: 'hello <b>there</b>', ...over });
  const ref = readRef(answer(), rows, { timeZone: 'UTC' });
  assert.deepEqual({ ...ref }, { state: 'saved', id: 'ast_ref1', day: '8 Dec', words: 'hello <b>there</b>', consent: 'given' });
  assert.ok(!JSON.stringify(ref).includes('secret-name'), 'the app\'s file name is not kept');
  assert.equal(readRef(answer({ assetId: 'ast_ref2' }), rows).consent, 'none');
  assert.equal(readRef(answer({ assetId: 'ast_ref3' }), rows).consent, 'unlisted', 'a row of another kind is not this clip\'s consent');
  assert.equal(readRef(answer({ assetId: 'ast_missing' }), rows).consent, 'unlisted', 'not in the list of newest files: said so, not an error');
  assert.equal(readRef(answer(), null).consent, 'unknown', 'the rows could not be read');
  assert.equal(readRef({ ready: false, assetId: null, transcript: 'old' }, rows).state, 'none');
  assert.equal(readRef(answer({ assetId: null }), rows).state, 'unknown', 'ready without a clip named is not "saved"');
  assert.equal(readRef(answer({ assetId: '../x' }), rows).state, 'unknown');
  for (const damaged of [null, undefined, 'ready', [], {}, { ready: 'yes' }, { ready: 1 }]) assert.equal(readRef(damaged, rows).state, 'unknown', JSON.stringify(damaged));
  assert.equal(readRef(answer({ transcript: 'x'.repeat(900) }), rows).words.length, 500);
  assert.equal(readRef(answer({ createdAt: 'nonsense' }), rows).day, '');
});

test('the photo is read from the setting that names it and the asset rows; a missing picture is "set but not found"; damage reads as not known', () => {
  const rows = readAssets([{ id: 'ast_p1', kind: 'presenter_photo', url: '/files/uploads/ast_p1.jpg', voice_consent: 1 }, { id: 'ast_v1', kind: 'voice_ref', url: '/files/uploads/ast_v1.wav', voice_consent: 1 }]);
  const settings = (id) => ({ settings: { presenter: { photoAssetId: id } } });
  assert.deepEqual({ ...readPhoto(settings('ast_p1'), rows) }, { state: 'set', id: 'ast_p1', url: '/files/uploads/ast_p1.jpg', consent: 'given', found: true });
  assert.deepEqual({ ...readPhoto(settings('ast_gone'), rows) }, { state: 'set', id: 'ast_gone', url: null, consent: 'unlisted', found: false });
  assert.equal(readPhoto(settings('ast_v1'), rows).found, false, 'a voice clip is not a photo');
  assert.equal(readPhoto(settings(''), rows).state, 'none');
  assert.equal(readPhoto(settings(undefined), rows).state, 'none');
  assert.equal(readPhoto({ settings: {} }, rows).state, 'none');
  assert.equal(readPhoto(settings('ast_p1'), null).found, false, 'the rows could not be read');
  assert.equal(readPhoto(settings('ast_p1'), null).consent, 'unknown', 'a list that could not be read is not the same as a row that is not in it');
  for (const damaged of [null, undefined, 'x', [], {}, { settings: 'x' }, settings(5), settings('../x'), settings({})]) {
    const got = readPhoto(damaged, rows).state;
    assert.ok(got === 'unknown' || got === 'none', JSON.stringify(damaged));
  }
  for (const damaged of [null, undefined, 'x', [], {}, { settings: 'x' }, settings(5), settings('../x')]) assert.equal(readPhoto(damaged, rows).state, 'unknown', `damaged: ${JSON.stringify(damaged)}`);
});

test('the facts about this computer: the model, the Windows voices and the animated presenter; folder and program names are never kept', () => {
  assert.equal(readModel({ voices: [], modelReady: true }), 'ready');
  assert.equal(readModel({ modelReady: false }), 'missing');
  for (const damaged of [null, {}, { modelReady: 'yes' }, [], 'x']) assert.equal(readModel(damaged), 'unknown');
  assert.deepEqual([...readWindows([{ name: 'Voice One', culture: 'en-US' }, { name: '  ' }, null, { name: 5 }, { name: 'Two' }])].map((v) => [v.name, v.culture]), [['Voice One', 'en-US'], ['Two', '']]);
  assert.equal(readWindows({ not: 'a list' }), null);
  assert.equal(readWindows(null), null);
  assert.equal(readWindows(Array.from({ length: 200 }, (_, i) => ({ name: `v${i}` }))).length, 200, 'every voice of the PC');
  assert.equal(readWindows([{ name: 'x'.repeat(300) }])[0].name.length, 80);
  assert.equal(readRig({ configured: true, rigDir: 'rig-folder-name', rhubarbPath: 'tool.exe' }), 'ready');
  assert.equal(readRig({ configured: false }), 'none');
  for (const damaged of [null, {}, { configured: 'yes' }, [], 'x']) assert.equal(readRig(damaged), 'unknown');
});

test('the brand memory summary has the four fixed lists; a damaged value is an empty list; a prototype name is never read as a field', () => {
  const sum = memorySummary({ doList: ['  Always say hello  ', '', 3, 'Second'], avoidList: 'not a list', vocabulary: ['Word'], notes: '  my notes  ', __proto__: { doList: ['evil'] }, other: ['no'] });
  assert.deepEqual(sum.map((s) => s.name), ['doList', 'avoidList', 'vocabulary', 'notes']);
  assert.deepEqual(sum.map((s) => [...s.lines]), [['Always say hello', 'Second'], [], ['Word'], ['my notes']]);
  const inherited = Object.create({ doList: ['from the prototype'] });
  assert.deepEqual([...memorySummary(inherited)[0].lines], []);
  for (const damaged of [null, undefined, 'x', [], 3]) assert.deepEqual(memorySummary(damaged).map((s) => s.lines.length), [0, 0, 0, 0]);
  assert.equal(memorySummary({ doList: Array.from({ length: 200 }, (_, i) => `line ${i}`) })[0].lines.length, 60);
  assert.equal(memorySummary({ doList: ['x'.repeat(900)] })[0].lines[0].length, 400);
  assert.equal(memorySummary({ notes: 'n'.repeat(9000) })[3].lines[0].length, 4000);
});

test('an error gets its sentence from its code and status only', () => {
  const e = (code, status) => Object.assign(new Error('RAW-WORDS-OF-THE-APP C:/Users/x/secret.wav'), { code, status });
  assert.equal(kindOf(e('laptop_only', 403)), 'laptop');
  assert.equal(kindOf(e('csrf', 403)), 'stale');
  assert.equal(kindOf(e('bad_origin', 403)), 'stale');
  assert.equal(kindOf(e('offline', 0)), 'offline');
  assert.equal(kindOf(e('timeout', 0)), 'offline');
  assert.equal(kindOf(e('payload_too_large', 413)), 'tooBig');
  assert.equal(kindOf(e(undefined, 413)), 'tooBig');
  assert.equal(kindOf(e('validation_failed', 422)), 'rejected');
  assert.equal(kindOf(e('not_found', 404)), 'other');
  for (const odd of [null, undefined, {}, 'x', 3]) assert.equal(kindOf(odd), 'other');
  assert.equal(extOf('a.B.WAV'), '.wav');
  assert.equal(extOf('noext'), '');
  assert.equal(extOf(null), '');
});

test('the group is registered right after Accounts and before Publishing rules, is a live group with no field cards, and has its name and line; a link opens it on a card or on nothing', () => {
  assert.deepEqual(GROUP_IDS.slice(GROUP_IDS.indexOf('accounts'), GROUP_IDS.indexOf('accounts') + 2), ['accounts', 'personal']);
  assert.ok(LIVE_GROUPS.includes('personal'));
  assert.deepEqual(GROUPS.find((g) => g.id === 'personal').cards, [], 'its cards are drawn by its own file, so no older field is drawn twice');
  assert.equal(W.groups.personal, 'Personalization');
  assert.ok(W.about.personal.length > 20);
  for (const id of CARD_IDS) assert.deepEqual(resolveTarget(['personal'], { field: id }), { group: 'personal', field: id });
  assert.deepEqual(resolveTarget(['personal'], {}), { group: 'personal', field: null });
  for (const odd of ['__proto__', 'constructor', 'toString', 'nope', '', 'a"b', ['photo'], null, 3, 'photo-remove', 'confirm']) assert.deepEqual(resolveTarget(['personal'], { field: odd }), { group: 'personal', field: null }, String(odd));
  assert.deepEqual(resolveTarget(['accounts'], { field: 'photo' }), { group: 'accounts', field: null }, 'a card name means nothing in another group');
  assert.deepEqual(resolveTarget(['personal'], { field: 'memory.doList' }), { group: 'brand', field: 'memory.doList' }, 'a setting still opens its own group');
});
