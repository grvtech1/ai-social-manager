// The page sends back who it said reads his words: with every upload of a take and with every press that starts the hearing or the first edit
// (kept by src/content/words-reader.js). And Edit says it when Google's AI was not asked. Fake calls only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { truthOf } from '../public/v5/core/send-truth.model.js';
import { recordApi } from '../public/v5/features/record/record.api.js';
import { editApi } from '../public/v5/features/edit/edit.api.js';
import { takesApi } from '../public/v5/features/takes/takes.api.js';
import { uploadRecording } from '../public/v5/features/edit/edit.upload.js';
import { createUploadPart } from '../public/v5/features/edit/edit.upload.route.js';
import { createNoWords } from '../public/v5/features/edit/nowords.route.js';
import { createOffer } from '../public/v5/features/edit/first.offer.js';

const file = { name: 'a.mp4', type: 'video/mp4' };
const readerIn = (path) => new URL(path, 'http://x').searchParams.get('reader');
const settle = () => new Promise((resolve) => { setTimeout(resolve, 5); });

test('an upload carries the reader the page showed, with the key', async () => {
  const raw = { soundGoes: 'pc', rendersInCloud: false, voiceHeard: 'pc', voiceMakes: true, keys: { camera: 'pc|false', voice: 'pc|false|true', reader: 'here' }, why: null };
  assert.equal(truthOf(raw).keys.reader, 'here');
  const sent = [];
  await uploadRecording({ calls: { upload: async (...args) => { sent.push(args); return {}; } }, id: 'cnt_1', file, consent: true, truth: { keys: () => truthOf(raw).keys, refresh: async () => null } });
  assert.deepEqual([sent[0][2].truthKey, sent[0][2].reader], ['pc|false', 'here']);
});

test('the upload call puts it in the address; without one nothing is sent', async () => {
  const paths = [];
  const api = async (method, path) => { paths.push(path); return {}; };
  await recordApi(api).upload('c', file, { consent: true, truthKey: 'pc|false', reader: 'here' });
  await recordApi(api).upload('c', file, { consent: true, truthKey: 'pc|false' });
  assert.deepEqual(paths.map(readerIn), ['here', null]);
});

const ASKS = Object.freeze({ versionId: 'v1', reader: 'google', files: [], takes: 'mark' }); // what the server says the page shows: sent back as it is

test('the presses say it too', async () => {
  const seen = [];
  const api = async (method, path, body) => { seen.push(body); return {}; };
  await editApi(api).hear('c', [], 'google');
  await editApi(api).hear('c', ['ast_b'], 'none');
  await editApi(api).makeFirst('c', true, 'here');
  await editApi(api).makeFirst('c', true, 'google', ['ast_b']);
  await takesApi(api).hear('c', ['ast_b'], 'google');
  await takesApi(api).hear('c', []);
  await takesApi(api).hear('c', [], 'google', ['ast_b']);
  for (const press of [() => editApi(api).hear('c', [], 'google', ['ast_b'], ASKS), () => takesApi(api).hear('c', [], 'google', ['ast_b'], ASKS), () => editApi(api).makeFirst('c', true, 'google', ['ast_b'], ASKS), () => takesApi(api).choose('c', ASKS)]) {
    await press();
    assert.deepEqual(seen.pop().asks, ASKS);
  }
  assert.deepEqual(seen, [{ reader: 'google' }, { again: ['ast_b'], reader: 'none' }, { ai: true, reader: 'here' }, { ai: true, reader: 'google', takeIds: ['ast_b'] }, { again: ['ast_b'], reader: 'google' }, {}, { reader: 'google', takeIds: ['ast_b'] }]);
});

test('Find my words and Make my first edit send the reader the page was drawn with', async () => {
  for (const [name, args] of [['find', ['cnt_1', [], 'google', ['ast_b'], ASKS]], ['make', ['cnt_1', true, 'google', ['ast_a'], ASKS]]]) {
    const asked = [];
    const log = async (...got) => { asked.push(got); };
    const part = createUploadPart({ calls: { hear: log, makeFirst: log }, id: 'cnt_1', redraw() {}, reload: async () => {} });
    part.page({ mode: 'waiting', kind: 'recording', raw: { takes: { takes: [], jobs: {}, reader: 'google', toHear: ['ast_b'], asks: ASKS, kaggle: false, firstEdit: { ready: false, takeIds: ['ast_a'], making: null } } } });
    part.click({ target: { closest: () => ({ dataset: { [name]: '' } }) } });
    await settle();
    assert.deepEqual(asked, [args], name);
  }
});

test('the offer for a first edit from every take sends the reader it named, also when he takes the simple rules', async () => {
  for (const ai of [true, false]) {
    const asked = [];
    const offer = createOffer({ state: () => ({ s: { draft: {}, raw: { editor: { firstEdit: { takes: 2, ai: 'google', takeIds: ['ast_a', 'ast_b'], asks: ASKS } } } } }), draw() {}, signal: new AbortController().signal,
      make: { start: async (...got) => { asked.push(got); return { job: { id: 'j' } }; }, job: async () => ({ status: 'succeeded' }), done: async () => {} }, timers: { setTimeout: (go) => setTimeout(go, 0) } });
    await offer.press(ai);
    assert.deepEqual(asked, [[ai, 'google', ['ast_a', 'ast_b'], ASKS]]);
  }
});

const text = (markup) => String(markup).replace(/<[^>]*>/g, ' ').replace(/&#39;/g, '\'').replace(/&quot;/g, '"').replace(/\s+/g, ' ').replace(/ ([.,])/g, '$1').trim();
const row = (takes, calls = {}) => createNoWords({ calls, id: 'cnt_1', draw() {}, load() {}, reopen() {}, signal: new AbortController().signal, state: () => ({ raw: { takes: { withoutWords: null, jobs: {}, takes: [], ...takes } } }) });

test('"Hear it again" sends it', async () => {
  const asked = [];
  const part = row({ reader: 'google', asks: ASKS, withoutWords: { files: 1, without: [{ id: 'ast_a', name: 'a.mp4', why: 'It has no sound.' }] } }, { hear: async (...got) => { asked.push(got); throw new Error('enough'); } });
  part.click({ nowords: 'again' });
  await settle();
  assert.deepEqual(asked, [['cnt_1', ['ast_a'], 'google', null, ASKS]]);
});

test('Edit says in one line that Google\'s AI was not asked, with the way to ask it', () => {
  const said = row({ aiNotAsked: true }).row();
  assert.equal(text(said), 'This edit was made with simple rules. Google\'s AI did not read your words, because the app had not told you that it would. To ask it, press "Write the words again" on each take in Your takes.');
  assert.match(String(said), /href="#\/takes\/cnt_1"/);
  for (const aiNotAsked of [false, undefined]) assert.equal(row({ aiNotAsked }).row(), '');
});
