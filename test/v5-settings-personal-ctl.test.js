// App v5 (UI3 Settings slice C2, personalization): the controller of the group, with no DOM, run against a stand-in for the app (no real file, voice, photo,
// account or network). What this proves: a read changes nothing; every change is asked first and sent once; the sentence of a finished change is from the state read
// back (never from what was pressed, never "nothing changed" unless the read shows it); a phone sends nothing; a refusal, a lost connection and a stale page each have
// their own sentence from the CODE; the app's own words, file names and paths are nowhere in the state; a late answer draws nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPersonalController } from '../public/v5/features/settings/personal.ctl.js';
import { personal as P } from '../public/v5/strings/en.personal.js';
import { RAW, refusal, fakeApp, clipInput, photoInput, bytes, MP3, WAV, JPEG } from './v5-personal-fake-app.mjs';

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 14; i += 1) await tick(); };
const OLD_CLIP = { id: 'ast_old', words: 'old words', consent: 1 };

function rig({ phone = false, blocked = false, engine = 'kokoro', voice = 'af_heart', speed = 1.1, ...app } = {}) {
  const fake = fakeApp({ engine, ...app });
  const flags = { phone, blocked, phoneSeen: 0 };
  const ctl = createPersonalController({
    request: fake.request, upload: fake.upload, timeZone: 'UTC',
    phone: () => flags.phone, onPhone: () => { flags.phone = true; flags.phoneSeen += 1; }, blocked: () => flags.blocked,
    inputs: () => ({ engine, voice, speed }),
  });
  const states = [];
  ctl.subscribe((s) => states.push(s));
  return { ...fake, ctl, flags, states, st: () => ctl.state() };
}
const opened = async (over) => { const r = rig(over); await r.ctl.load(); return r; };
const noSecrets = (r) => { const text = JSON.stringify(r.st()); assert.ok(!text.includes('RAW-WORDS') && !text.includes('onerror') && !text.includes('secret') && !text.includes('someone') && !text.includes('my-own-name'), 'no sentence, path or file name of the app or the person in the state'); };

test('load reads the clip, the photo and the facts with GET only, in a fixed order, and changes nothing', async () => {
  const r = await opened({ clip: OLD_CLIP, photoId: 'ast_pic9' });
  assert.deepEqual(r.writes(), []);
  assert.deepEqual(r.reads(), ['/api/settings/voice-ref', '/api/assets', '/api/settings', '/api/assets', '/api/voices/kokoro', '/api/presenter/animated/status']);
  const s = r.st();
  assert.equal(s.ref.status, 'ready');
  assert.deepEqual({ ...s.ref.data }, { state: 'saved', id: 'ast_old', day: '8 Dec', words: 'old words', consent: 'given' });
  assert.equal(s.photo.data.state, 'set');
  assert.equal(s.photo.data.consent, 'given');
  assert.equal(s.photo.data.url, '/files/uploads/ast_pic9.png');
  assert.equal(s.tools.data.model, 'ready');
  assert.equal(s.tools.data.rig, 'ready');
  assert.equal(s.tools.data.windows, 'off', 'the Windows voices are only asked for when the engine is a Windows voice');
  assert.equal(s.confirm, null);
  noSecrets(r);
});

test('with the Windows voice engine the voices are read too; a part that cannot be read is a failed part with its kind, and a phone reads the same', async () => {
  const r = await opened({ engine: 'sapi', phone: true, rules: { 'GET /api/settings/voice-ref': { throw: refusal('offline', 0) } } });
  assert.ok(r.reads().includes('/api/voices'));
  assert.deepEqual(r.st().tools.data.windows.map((v) => v.name), ['Voice One']);
  assert.equal(r.st().ref.status, 'failed');
  assert.equal(r.st().ref.kind, 'offline');
  assert.equal(r.st().photo.status, 'ready');
  assert.deepEqual(r.writes(), []);
  noSecrets(r);
});

test('a damaged answer reads as not known, never as saved: the clip, the photo and the facts', async () => {
  const r = rig();
  const orig = r.request;
  const damaged = createPersonalController({
    upload: r.upload, timeZone: 'UTC', inputs: () => ({ engine: 'kokoro', voice: 'af_heart', speed: 1 }),
    request: async (method, path, body) => { if (path === '/api/settings/voice-ref') return { ready: 'yes' }; if (path === '/api/settings') return { settings: 'x' }; if (path === '/api/voices/kokoro') return 'x'; if (path === '/api/presenter/animated/status') return []; return orig(method, path, body); },
  });
  await damaged.load();
  assert.equal(damaged.state().ref.status, 'failed');
  assert.equal(damaged.state().photo.status, 'failed');
  assert.equal(damaged.state().tools.data.model, 'unknown');
  assert.equal(damaged.state().tools.data.rig, 'unknown');
  assert.equal(damaged.state().ref.data, null, 'a failed part holds no data');
});

test('a phone sends nothing: save, remove, confirm and the sample are each told "laptop" and no request leaves', async () => {
  const r = await opened({ phone: true, clip: OLD_CLIP, photoId: 'ast_pic9' });
  const before = r.calls.length;
  r.ctl.askSave('ref', clipInput());
  assert.equal(r.st().message.kind, 'laptop');
  r.ctl.askRemove('ref');
  r.ctl.askRemove('photo');
  r.ctl.askSave('photo', photoInput());
  await r.ctl.confirm();
  await r.ctl.play();
  assert.equal(r.st().confirm, null);
  assert.equal(r.calls.length, before, 'nothing was sent after the reads');
  assert.deepEqual(r.writes(), []);
});

test('a save is checked first: each wrong thing has its own sentence and its own control to focus, and nothing is sent', async () => {
  const r = await opened();
  const cases = [
    ['ref', clipInput({ file: { name: 'a.txt', size: 5, head: WAV } }), 'badType', 'file'],
    ['ref', clipInput({ file: { name: 'a.wav', size: 0, head: WAV } }), 'empty', 'file'],
    ['ref', clipInput({ file: { name: 'a.wav', size: 30 * 1024 * 1024 + 1, head: WAV } }), 'refTooBig', 'file'],
    ['ref', clipInput({ file: { name: 'a.wav', size: 5, head: MP3 } }), 'badContent', 'file'],
    ['ref', clipInput({ file: undefined }), 'noFile', 'file'],
    ['ref', clipInput({ words: '   ' }), 'noWords', 'words'],
    ['ref', clipInput({ words: 'a'.repeat(501) }), 'wordsLong', 'words'],
    ['ref', clipInput({ consent: false }), 'noConsent', 'consent'],
    ['ref', clipInput({ consent: 'yes' }), 'noConsent', 'consent'],
    ['ref', clipInput({ consent: undefined }), 'noConsent', 'consent'],
    ['photo', photoInput({ file: { name: 'a.png', size: 25_000_001, head: JPEG } }), 'photoTooBig', 'file'],
    ['photo', photoInput({ file: { name: 'a.png', size: 5, head: JPEG } }), 'badContent', 'file'],
    ['photo', photoInput({ file: { name: 'a.gif', size: 5, head: JPEG } }), 'badType', 'file'],
    ['photo', photoInput({ consent: false }), 'noConsent', 'consent'],
  ];
  for (const [which, input, kind, focus] of cases) {
    r.ctl.askSave(which, input);
    assert.equal(r.st().confirm, null, `${which} ${kind}: no question opens`);
    assert.equal(r.st().message.kind, kind, `${which} ${kind}`);
    assert.equal(r.st().message.focus, focus, `${which} ${kind}: focus`);
    assert.equal(r.st().message.text, P.errors[kind]);
    assert.equal(r.st().message.scope, which);
  }
  r.ctl.askSave('other', clipInput());
  r.ctl.askSave('__proto__', clipInput());
  assert.deepEqual(r.writes(), []);
});

test('a clip: Save opens a question and sends nothing; Cancel closes it; Yes sends ONE request (a double press too), reads again, and says what the read shows', async () => {
  const r = await opened({ clip: OLD_CLIP });
  const input = clipInput({ words: '  hello there  ' });
  r.ctl.askSave('ref', input);
  assert.deepEqual(r.st().confirm, { kind: 'ref-save' });
  assert.deepEqual(r.writes(), [], 'nothing is sent by the first press');
  r.ctl.cancel();
  assert.equal(r.st().confirm, null);
  await r.ctl.confirm();
  assert.deepEqual(r.writes(), [], 'a Yes with no question open sends nothing');
  r.ctl.askSave('ref', input);
  const seen = [];
  r.hooks.onWrite = (m, p) => seen.push([m, p]);
  const first = r.ctl.confirm();
  const second = r.ctl.confirm(); // a double press that reaches the controller before the first request ends
  await Promise.all([first, second]);
  await flush();
  assert.equal(r.writes().length, 1, 'one request');
  const [tag, method, path, file, opts] = r.writes()[0];
  assert.equal(tag, 'UPLOAD');
  assert.equal(method, 'POST');
  const url = new URL(path, 'http://example.test');
  assert.equal(url.pathname, '/api/settings/voice-ref');
  assert.deepEqual(Object.fromEntries(url.searchParams), { filename: 'voice-reference.wav', voice_consent: '1', transcript: 'hello there' });
  assert.equal(file, input.body, 'the file itself is the body');
  assert.deepEqual(opts, { raw: true, headers: { 'Content-Type': 'audio/wav' } });
  assert.equal(r.st().ref.data.id, 'ast_ref1', 'the part was read again: it shows the new clip');
  assert.equal(r.st().ref.data.consent, 'given');
  assert.deepEqual([r.st().message.tone, r.st().message.kind, r.st().message.text], ['ok', 'done', P.said.refSaved]);
  assert.equal(r.st().busy, null);
  assert.equal(r.st().done, 1);
  assert.equal(r.reads().filter((p) => p === '/api/settings/voice-ref').length, 2, 'read at the start and once after the change');
  noSecrets(r);
});

test('a clip the app refuses: the sentence is from the code, the old clip is shown to be still saved (the read proves it), and nothing of the app\'s words appears', async () => {
  for (const [code, status, kind] of [['validation_failed', 422, 'rejected'], ['payload_too_large', 413, 'tooBig'], ['rate_limited', 429, 'other'], ['internal', 500, 'other']]) {
    const r = await opened({ clip: OLD_CLIP, rules: { 'POST /api/settings/voice-ref': { throw: refusal(code, status) } } });
    r.ctl.askSave('ref', clipInput());
    await r.ctl.confirm();
    const m = r.st().message;
    assert.equal(m.kind, kind, code);
    assert.equal(m.text, `${P.errors[kind]} ${P.errors.stillThere}`, 'the read shows the old clip is still in use');
    assert.equal(r.st().ref.data.id, 'ast_old');
    assert.equal(r.writes().length, 1);
    noSecrets(r);
  }
  const none = await opened({ rules: { 'POST /api/settings/voice-ref': { throw: refusal('validation_failed', 422) } } });
  none.ctl.askSave('ref', clipInput());
  await none.ctl.confirm();
  assert.equal(none.st().message.text, `${P.errors.rejected} ${P.errors.noneNow}`, 'nothing was saved before, and the read shows none now');
});

test('a lost connection says nothing of "still in use": the app may have saved. If the read shows the new clip it says so; if not it only says to look', async () => {
  const lost = await opened({ clip: OLD_CLIP, rules: { 'POST /api/settings/voice-ref': { throw: refusal('offline', 0), after: true } } });
  lost.ctl.askSave('ref', clipInput());
  await lost.ctl.confirm();
  assert.equal(lost.st().message.tone, 'info');
  assert.equal(lost.st().message.text, P.errors.refSavedLost, 'the app saved it although the answer was lost, and the read shows it');
  assert.equal(lost.st().ref.data.id, 'ast_ref1');
  const dropped = await opened({ clip: OLD_CLIP, rules: { 'POST /api/settings/voice-ref': { throw: refusal('offline', 0) } } });
  dropped.ctl.askSave('ref', clipInput());
  await dropped.ctl.confirm();
  assert.equal(dropped.st().message.kind, 'offline');
  assert.equal(dropped.st().message.text, P.errors.offline, 'no claim about what was kept');
  assert.equal(dropped.st().message.retry, true, 'Try again reads the state again; it never sends the file again');
  assert.equal(dropped.writes().length, 1);
  assert.equal(dropped.st().ref.data.id, 'ast_old', 'and the part was read again');
});

test('a refusal because the page is stale or the page is not the laptop says so by its code; "laptop only" limits the page', async () => {
  const stale = await opened({ rules: { 'POST /api/settings/voice-ref': { throw: refusal('csrf', 403) } } });
  stale.ctl.askSave('ref', clipInput());
  await stale.ctl.confirm();
  assert.equal(stale.st().message.kind, 'stale');
  assert.equal(stale.st().message.reload, true);
  assert.equal(stale.st().message.retry, false);
  assert.equal(stale.st().message.text, P.errors.stale, 'only its own sentence: no claim about what the read shows');
  const lap = await opened({ rules: { 'POST /api/settings/voice-ref': { throw: refusal('laptop_only', 403) } } });
  lap.ctl.askSave('ref', clipInput());
  await lap.ctl.confirm();
  assert.equal(lap.st().message.kind, 'laptop');
  assert.equal(lap.st().message.text, P.errors.laptop);
  assert.equal(lap.flags.phoneSeen, 1, 'the page was told it is limited to a phone\'s rights');
  lap.ctl.askSave('ref', clipInput());
  assert.equal(lap.writes().length, 1, 'and it sends nothing more');
});

test('one request at a time: a second Save or Yes while a change runs sends nothing, and the Save bar running blocks every change with its own sentence', { timeout: 10000 }, async () => {
  let release;
  const hold = new Promise((r) => { release = r; });
  const r = await opened({ clip: OLD_CLIP, hold });
  r.ctl.askSave('ref', clipInput());
  const running = r.ctl.confirm();
  await tick();
  assert.equal(r.st().busy, 'ref');
  r.ctl.askSave('photo', photoInput());
  r.ctl.askRemove('ref');
  await within(r.ctl.confirm(), 'a second Yes must not wait for the first request');
  assert.equal(r.writes().length, 1, 'only the first request left');
  assert.equal(r.st().confirm, null);
  release();
  await within(running, 'the first request');
  assert.equal(r.st().busy, null);
  const b = await opened({ blocked: true });
  b.ctl.askSave('ref', clipInput());
  assert.equal(b.st().message.kind, 'waiting');
  assert.equal(b.st().confirm, null);
  b.ctl.askRemove('photo');
  assert.deepEqual(b.writes(), []);
  b.flags.blocked = false;
  b.ctl.askSave('ref', clipInput());
  assert.deepEqual(b.st().confirm, { kind: 'ref-save' });
});

test('Remove the clip: asked first, then ONE DELETE, then read again; with nothing saved there is nothing to remove and nothing is sent', async () => {
  const r = await opened({ clip: OLD_CLIP });
  r.ctl.askRemove('ref');
  assert.deepEqual(r.st().confirm, { kind: 'ref-remove' });
  assert.deepEqual(r.writes(), []);
  const first = r.ctl.confirm();
  const second = r.ctl.confirm();
  await Promise.all([first, second]);
  assert.deepEqual(r.writes(), [['DELETE', '/api/settings/voice-ref', undefined]]);
  assert.equal(r.st().ref.data.state, 'none');
  assert.deepEqual([r.st().message.tone, r.st().message.text], ['ok', P.said.refRemoved]);
  r.ctl.askRemove('ref');
  assert.equal(r.st().message.kind, 'nothingToRemove');
  assert.equal(r.st().confirm, null);
  assert.equal(r.writes().length, 1);
});

test('a remove the app refuses says the clip is still saved only because the read shows it; Cancel sends nothing', async () => {
  const r = await opened({ clip: OLD_CLIP, rules: { 'DELETE /api/settings/voice-ref': { throw: refusal('internal', 500) } } });
  r.ctl.askRemove('ref');
  r.ctl.cancel();
  assert.deepEqual(r.writes(), []);
  r.ctl.askRemove('ref');
  await r.ctl.confirm();
  assert.equal(r.st().message.text, `${P.errors.other} ${P.errors.refStillThere}`);
  assert.equal(r.st().ref.data.state, 'saved');
  const lost = await opened({ clip: OLD_CLIP, rules: { 'DELETE /api/settings/voice-ref': { throw: refusal('offline', 0), after: true } } });
  lost.ctl.askRemove('ref');
  await lost.ctl.confirm();
  assert.equal(lost.st().message.text, P.errors.refGoneLost);
});

test('a photo is TWO requests (the picture, then the setting that puts it in use), asked first, and the part is read again from the app', async () => {
  const r = await opened();
  const input = photoInput();
  r.ctl.askSave('photo', input);
  assert.deepEqual(r.st().confirm, { kind: 'photo-save' });
  assert.deepEqual(r.writes(), []);
  const a = r.ctl.confirm();
  const b = r.ctl.confirm();
  await Promise.all([a, b]);
  const w = r.writes();
  assert.equal(w.length, 2);
  assert.equal(w[0][0], 'UPLOAD');
  assert.deepEqual(Object.fromEntries(new URL(w[0][2], 'http://example.test').searchParams), { kind: 'presenter_photo', usage_rights: 'owned', voice_consent: '1', filename: 'presenter-photo.png' });
  assert.equal(w[0][3], input.body);
  assert.deepEqual(w[0][4], { raw: true, headers: { 'Content-Type': 'image/png' } });
  assert.deepEqual(w[1], ['PUT', '/api/settings', { presenter: { photoAssetId: 'ast_pic1' } }]);
  assert.equal(r.st().photo.data.state, 'set');
  assert.equal(r.st().photo.data.id, 'ast_pic1');
  assert.equal(r.st().photo.data.consent, 'given');
  assert.equal(r.st().message.text, P.said.photoSaved);
  noSecrets(r);
});

test('a photo uploaded but not put in use is told so (the read shows no photo in use), after exactly two requests', async () => {
  const r = await opened({ rules: { 'PUT /api/settings': { throw: refusal('internal', 500) } } });
  r.ctl.askSave('photo', photoInput());
  await r.ctl.confirm();
  assert.equal(r.st().message.text, `${P.errors.other} ${P.errors.photoNotInUse}`);
  assert.equal(r.st().photo.data.state, 'none');
  assert.equal(r.writes().length, 2, 'the picture, then the setting');
});

test('a retry of the same photo reuses the uploaded picture; a different file uploads again', async () => {
  let failPut = true;
  const fake = fakeApp({});
  const real = fake.request;
  const request = async (m, p, b) => { if (m === 'PUT' && p === '/api/settings' && failPut) { fake.calls.push([m, p, b]); throw refusal('internal', 500); } return real(m, p, b); };
  const ctl = createPersonalController({ request, upload: fake.upload, timeZone: 'UTC' });
  await ctl.load();
  ctl.askSave('photo', photoInput({ stamp: 'same|1|1' }));
  await ctl.confirm();
  assert.equal(fake.writes().filter((c) => c[0] === 'UPLOAD').length, 1);
  assert.equal(ctl.state().photo.data.state, 'none');
  failPut = false;
  ctl.askSave('photo', photoInput({ stamp: 'same|1|1' }));
  await ctl.confirm();
  assert.equal(fake.writes().filter((c) => c[0] === 'UPLOAD').length, 1, 'the picture was not uploaded again');
  assert.equal(fake.writes().filter((c) => c[0] === 'PUT').length, 2);
  assert.equal(ctl.state().photo.data.state, 'set');
  assert.equal(ctl.state().message.text, P.said.photoSaved);
  // replacing it with another file uploads again
  ctl.askSave('photo', photoInput({ stamp: 'other|2|2' }));
  await ctl.confirm();
  assert.equal(fake.writes().filter((c) => c[0] === 'UPLOAD').length, 2);
  assert.equal(ctl.state().photo.data.id, 'ast_pic2');
});

test('a photo whose upload the app refuses sends no second request, and the read shows what is in use', async () => {
  const r = await opened({ photoId: 'ast_pic9', rules: { 'POST /api/assets': { throw: refusal('payload_too_large', 413) } } });
  r.ctl.askSave('photo', photoInput());
  await r.ctl.confirm();
  assert.equal(r.writes().length, 1, 'no PUT after a failed upload');
  assert.equal(r.st().message.text, `${P.errors.tooBig} ${P.errors.stillThere}`);
  assert.equal(r.st().photo.data.id, 'ast_pic9');
});

test('Remove the photo: asked first, one PUT with an empty id, then read again; the picture file is not deleted', async () => {
  const r = await opened({ photoId: 'ast_pic9' });
  r.ctl.askRemove('photo');
  assert.deepEqual(r.st().confirm, { kind: 'photo-remove' });
  assert.deepEqual(r.writes(), []);
  await Promise.all([r.ctl.confirm(), r.ctl.confirm()]);
  assert.deepEqual(r.writes(), [['PUT', '/api/settings', { presenter: { photoAssetId: '' } }]]);
  assert.equal(r.st().photo.data.state, 'none');
  assert.equal(r.st().message.text, P.said.photoRemoved);
  r.ctl.askRemove('photo');
  assert.equal(r.st().message.kind, 'nothingToRemove');
  const bad = await opened({ photoId: 'ast_pic9', rules: { 'PUT /api/settings': { throw: refusal('internal', 500) } } });
  bad.ctl.askRemove('photo');
  await bad.ctl.confirm();
  assert.equal(bad.st().message.text, `${P.errors.other} ${P.errors.photoStillThere}`);
});

test('a question closes when it is cancelled, and a new question replaces an open one; Cancel never sends', async () => {
  const r = await opened({ clip: OLD_CLIP, photoId: 'ast_pic9' });
  r.ctl.askRemove('ref');
  r.ctl.askRemove('photo');
  assert.deepEqual(r.st().confirm, { kind: 'photo-remove' });
  r.ctl.cancel();
  assert.equal(r.st().confirm, null);
  await r.ctl.confirm();
  assert.deepEqual(r.writes(), []);
});

test('the sample: only for the built-in voice with a good speed; one request even for a double press; the address is checked; the phone and failures say so', async () => {
  const r = await opened();
  await Promise.all([r.ctl.play(), r.ctl.play()]);
  assert.deepEqual(r.writes(), [['POST', '/api/voices/kokoro/preview', { voice: 'af_heart', speed: 1.1 }]]);
  assert.deepEqual({ ...r.st().sample }, { status: 'ready', url: '/files/media/previews/kokoro_af_heart_110.wav' });
  const other = await opened({ engine: 'indicf5' });
  await other.ctl.play();
  assert.equal(other.st().message.text, P.sample.notThisVoice);
  assert.deepEqual(other.writes(), []);
  const slow = await opened({ speed: 3 });
  await slow.ctl.play();
  assert.equal(slow.st().message.text, P.sample.badSpeed);
  assert.deepEqual(slow.writes(), []);
  const hostile = await opened({ rules: { 'POST /api/voices/kokoro/preview': { throw: refusal('internal', 500) } } });
  await hostile.ctl.play();
  assert.deepEqual([hostile.st().message.text, hostile.st().sample.status], [P.sample.failed, 'idle']);
  noSecrets(hostile);
});

test('a sample address that is not the app\'s own is never put in the state', async () => {
  for (const url of ['https://example.test/x.wav', 'data:audio/wav;base64,AAAA', '//example.test/files/x.wav', '/files/../x.wav', undefined]) {
    const fake = fakeApp({});
    const ctl = createPersonalController({ request: async (m, p, b) => (p === '/api/voices/kokoro/preview' ? { url } : fake.request(m, p, b)), upload: fake.upload, inputs: () => ({ engine: 'kokoro', voice: 'af_heart', speed: 1 }) });
    await ctl.play();
    assert.equal(ctl.state().sample.url, null, String(url));
    assert.equal(ctl.state().message.text, P.sample.failed);
  }
});

test('a change that ends after the page was left, and a read that is older than a newer one, draw nothing', async () => {
  let release;
  const hold = new Promise((r) => { release = r; });
  const r = await opened({ clip: OLD_CLIP, hold });
  const seen = [];
  r.ctl.subscribe((s) => seen.push(s));
  r.ctl.askSave('ref', clipInput());
  const running = r.ctl.confirm();
  await tick();
  const count = seen.length;
  r.ctl.destroy();
  release();
  await running;
  assert.equal(seen.length, count, 'a late answer draws nothing');
  assert.equal(r.flags.phoneSeen, 0);
  const s = await opened({ clip: OLD_CLIP });
  const slow = new Promise((res) => setTimeout(res, 0));
  await Promise.all([s.ctl.load(), slow, s.ctl.load()]);
  assert.equal(s.st().ref.status, 'ready');
});

test('the state is frozen: a caller cannot change what the controller holds', async () => {
  const r = await opened({ clip: OLD_CLIP });
  assert.throws(() => { r.st().message = 'x'; }, TypeError);
  assert.throws(() => { r.st().ref.data.id = 'x'; }, TypeError);
  assert.ok(Object.isFrozen(r.st().tools.data));
  assert.ok(bytes('a').length === 1 && MP3.length > 0);
});

const within = (promise, label, ms = 2000) => { // a hung request fails this test by name, it never hangs the run
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`still waiting: ${label}`)), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
};

test('a failed Put for file A never lets file B reuse A\'s uploaded picture: B uploads again and is the one put in use', { timeout: 10000 }, async () => {
  let failPut = true;
  const fake = fakeApp({});
  const request = async (m, p, b) => { if (m === 'PUT' && p === '/api/settings' && failPut) { fake.calls.push([m, p, b]); throw refusal('internal', 500); } return fake.request(m, p, b); };
  const ctl = createPersonalController({ request, upload: fake.upload, timeZone: 'UTC' });
  await ctl.load();
  ctl.askSave('photo', photoInput({ stamp: 'a|1|1', body: { tag: 'file-a' } }));
  await within(ctl.confirm(), 'A');
  assert.equal(ctl.state().photo.data.state, 'none', 'A was uploaded but is not in use');
  failPut = false;
  ctl.askSave('photo', photoInput({ stamp: 'b|2|2', body: { tag: 'file-b' } }));
  await within(ctl.confirm(), 'B');
  const uploads = fake.writes().filter((c) => c[0] === 'UPLOAD');
  assert.equal(uploads.length, 2, 'B was uploaded, not skipped');
  assert.equal(uploads[1][3].tag, 'file-b');
  assert.equal(ctl.state().photo.data.id, 'ast_pic2', 'the picture of B is the one in use');
  assert.equal(fake.writes().filter((c) => c[0] === 'PUT').at(-1)[2].presenter.photoAssetId, 'ast_pic2');
});

test('the done sentence comes from a fresh read, not from the press: an app that says yes while the state shows no change is told so', { timeout: 10000 }, async () => {
  const fake = fakeApp({ clip: OLD_CLIP });
  const upload = async () => ({ assetId: 'ast_ghost' }); // the app answers yes and changes nothing
  const ctl = createPersonalController({ request: fake.request, upload, timeZone: 'UTC' });
  await ctl.load();
  const readsBefore = fake.reads().length;
  ctl.askSave('ref', clipInput());
  await within(ctl.confirm(), 'clip');
  assert.ok(fake.reads().length > readsBefore, 'the part was read again after the change');
  assert.equal(ctl.state().message.kind, 'notShown');
  assert.equal(ctl.state().message.tone, 'error');
  assert.notEqual(ctl.state().message.text, P.said.refSaved);
  assert.equal(ctl.state().ref.data.id, 'ast_old', 'and the old clip is what the page shows');
  const photo = fakeApp({});
  const request = async (m, p, b) => (m === 'PUT' && p === '/api/settings' ? { ok: true } : photo.request(m, p, b)); // yes, and nothing changed
  const c2 = createPersonalController({ request, upload: photo.upload, timeZone: 'UTC' });
  await c2.load();
  c2.askSave('photo', photoInput());
  await within(c2.confirm(), 'photo');
  assert.equal(c2.state().message.kind, 'notShown');
});

test('a photo in use whose row is not among the newest files is not called "saved and in use"; the picture is only unconfirmed', { timeout: 10000 }, async () => {
  const fake = fakeApp({});
  const request = async (m, p, b) => { if (m === 'GET' && p === '/api/assets') return []; return fake.request(m, p, b); };
  const ctl = createPersonalController({ request, upload: fake.upload, timeZone: 'UTC' });
  await ctl.load();
  ctl.askSave('photo', photoInput());
  await within(ctl.confirm(), 'photo');
  assert.equal(ctl.state().photo.data.found, false);
  assert.equal(ctl.state().photo.data.consent, 'unlisted');
  assert.notEqual(ctl.state().message.text, P.said.photoSaved);
  assert.equal(ctl.state().message.tone, 'error');
});

test('an older, slower read never replaces a newer one', { timeout: 10000 }, async () => {
  let release;
  const slow = new Promise((r) => { release = r; });
  const fake = fakeApp({ clip: { id: 'ast_new', words: 'new words', consent: 1 } });
  let firstRefRead = true;
  const request = async (m, p, b) => {
    if (m === 'GET' && p === '/api/settings/voice-ref' && firstRefRead) {
      firstRefRead = false;
      await slow;
      return { ready: true, assetId: 'ast_old', createdAt: '2026-12-01T10:00:00Z', transcript: 'old words' };
    }
    return fake.request(m, p, b);
  };
  const ctl = createPersonalController({ request, upload: fake.upload, timeZone: 'UTC' });
  const first = ctl.load();
  await tick();
  await within(ctl.load(), 'second load');
  assert.equal(ctl.state().ref.data.id, 'ast_new');
  release();
  await within(first, 'first load');
  assert.equal(ctl.state().ref.data.id, 'ast_new', 'the older answer was dropped');
  assert.equal(ctl.state().ref.data.words, 'new words');
});
