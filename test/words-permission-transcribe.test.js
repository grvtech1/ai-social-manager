// The fourth review of the words permission (Dec 2026), 3 to 5: one press on "Find my words" is one job, it listens to exactly the takes it named, and
// the spelling and the meaning that follow are asked about the takes as they were at that press. The jobs run as the app runs them: taken from the
// queue, by the app's own handler, while the queue says "running". The tests with a number fail on 74412fda; the last ones say what must keep
// working. The hearing is a stand-in, the network only counts, the words are made up: no model and no Kaggle is ever started.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FIRST, GOOGLE, KEYS, SECOND, busy, call, freeOnly, hostsOf, newVersion, page, reply, sentBy, video, words } from './words-permission-helpers.js';
import { QUIET, addFile, hearing, metaOf, offlineModel } from './heard-here-helpers.js';
import { UPLOAD_SETTLE_MS, queueUploadChain } from '../src/content/recording-route.js';
import { transcribeTakes } from '../src/content/takes-job.js';
import { keepReader } from '../src/content/words-reader.js';
import { BY_MODEL } from '../src/content/recording-package.js';
import { currentVersion } from '../src/content/store.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { cancelJob, claimNext, complete, enqueue, fail, retryJob } from '../src/jobs/queue.js';

const HEAR = 'takes.transcribe';
const LEFT_OUT = [{ from: 0, to: 65 }];
const SECRET = /secret|bhaav|batana|grahak/;
const free = (v) => { v.settings = freeOnly(v.settings); return v; };
const setMeta = (v, id, path, value) => v.db.run('UPDATE assets SET meta_json = json_set(meta_json, ?, json(?)) WHERE id = ?', path, JSON.stringify(value), id);
const leaveOut = async (v, id, ranges) => assert.equal((await call(v, 'PUT', `/api/assets/${id}/exclude`, { ranges })).status, 200);
const answers = (v) => v.ids.map((id) => { const { toldReader = null, toldRev = 0 } = metaOf(v, id); return [toldReader, toldRev]; });
const hearJobs = (v) => v.db.all('SELECT id, status FROM jobs WHERE type = ? ORDER BY rowid', HEAR);
const nameOf = (v, id) => v.db.get('SELECT original_name AS name FROM assets WHERE id = ?', id).name;

/** "Write the words again" on these takes, on the page as it was (`shown`), else as it is now. */
async function again(v, ids, { shown = null, reader = 'google', takeIds = undefined } = {}) {
  const { asks, toHear } = shown ?? await page(v, HEAR);
  return call(v, 'POST', `/api/content/${v.contentId}/takes/transcribe`, { reader, takeIds: takeIds ?? toHear, again: ids, asks });
}

const SAID = { '0.mp4': FIRST.words, '1.mp4': SECOND.words };
/** The next hearing of the queue, run while the queue says "running". `heard`: the files the stand-in listened to. `kaggle`: they go to a stand-in for Kaggle. */
async function runNext(t, v, { said = SAID, answer = busy, meanwhile = () => {}, kaggle = false } = {}) {
  const claimed = claimNext(v.db, 'worker', 60_000, new Date(Date.now() + 10 * UPLOAD_SETTLE_MS), { types: [HEAR] });
  assert.ok(claimed, 'a hearing waits');
  const seen = [];
  const listen = hearing(said, seen);
  const asr = async ({ files }) => {
    files.forEach((f) => seen.push({ name: nameOf(v, f.name) }));
    await meanwhile();
    return { results: Object.fromEntries(files.map((f) => [f.name, { hindi: { words: said[nameOf(v, f.name)].map((w) => ({ w: w.text, s: w.start, e: w.end, p: 0.9 })) } }])), cleanup: null };
  };
  const ears = kaggle ? { kaggleClient: {}, asr, localReady: () => false } : { localReady: () => true, hear: async (args) => { const got = await listen(args); await meanwhile(); return got; } };
  const handlers = createHandlers({ db: v.db, secrets: KEYS, getSettings: () => v.settings, _transcribe: (args) => transcribeTakes({ ...args, measure: QUIET, ...ears }) });
  const ran = await sentBy(t, () => handlers[HEAR](claimed.payload, { log: () => {}, heartbeat: () => {}, signal: null, job: claimed }), answer);
  if (ran.error) fail(v.db, claimed.id, ran.error); else complete(v.db, claimed.id, null);
  return { ...ran, id: claimed.id, heard: seen.map((s) => s.name) };
}

/* 3. Two presses are two questions */

const paused = (v, id) => v.db.run("UPDATE jobs SET status = 'paused' WHERE id = ?", id);
for (const [state, make] of [
  ['waits', () => {}],
  ['runs', (v) => claimNext(v.db, 'worker', 60_000, new Date(), { types: [HEAR] })],
  ['is paused', paused],
]) {
  test(`3. one take is pressed, and another one while that job ${state}: the second press is refused and gives no yes`, async () => {
    const v = free(video('rules', 'rules'));
    const [a, b] = v.ids;
    const shown = await page(v, HEAR);
    const first = await again(v, [a], { shown });
    assert.equal(first.status, 202);
    make(v, first.data.id);
    const second = await again(v, [b], { shown });
    assert.deepEqual([second.status, answers(v), hearJobs(v).length], [409, [['google', 1], ['rules', 0]], 1]);
    assert.match(second.error.message, /already listening/);
  });
}

test('3. ... and once the first is done, the second press on the page as it is then is heard', async (t) => {
  const v = free(video('rules', 'rules'));
  const [a, b] = v.ids;
  const shown = await page(v, HEAR);
  const first = await again(v, [a], { shown });
  await again(v, [b], { shown });
  const one = await runNext(t, v);
  assert.deepEqual([one.id, one.heard, one.sent, one.error], [first.data.id, ['0.mp4'], [], null], 'nobody was told about the other take, so no AI is asked');
  const second = await again(v, [b]);
  assert.equal(second.status, 202);
  assert.notEqual(second.data.id, first.data.id);
  assert.deepEqual(answers(v), [['google', 1], ['google', 1]]);
  assert.deepEqual((await runNext(t, v)).heard, ['1.mp4']);
});

test('3. the same press twice, on the page of before or as it is now, is one job and one yes', async () => {
  const v = free(video('rules', 'rules'));
  const shown = await page(v, HEAR);
  const first = await again(v, [v.ids[0]], { shown });
  const had = answers(v);
  for (const more of [{ shown }, {}]) {
    const next = await again(v, [v.ids[0]], more);
    assert.deepEqual([next.status, next.data.id, answers(v)], [202, first.data.id, had]);
  }
  assert.equal(hearJobs(v).length, 1);
});

test('3. the same takes, and something changed since the first press: another question, not the job that waits', async () => {
  for (const change of [
    (v) => leaveOut(v, v.ids[1], LEFT_OUT),
    (v) => setMeta(v, v.ids[1], '$.transcript.words[1].text', 'gupt'),
    (v) => keepReader(v.db, v.contentId, 'rules'),
  ]) {
    const v = free(video('google', 'google'));
    assert.equal((await again(v, [v.ids[0]])).status, 202);
    await change(v);
    const had = answers(v);
    assert.deepEqual([(await again(v, [v.ids[0]])).status, answers(v), hearJobs(v).length], [409, had, 1]);
  }
});

test('3. a no pressed while the hearing waits counts at once: the take is heard, and no AI is asked', async (t) => {
  const v = free(video('google', 'google'));
  assert.equal((await again(v, [v.ids[0]])).status, 202);
  assert.equal((await again(v, [v.ids[0]], { reader: 'none' })).status, 409);
  assert.equal(metaOf(v, v.ids[0]).toldReader, 'none');
  const { heard, sent, error } = await runNext(t, v);
  assert.deepEqual([heard, sent, error], [['0.mp4'], [], null]);
});

/* 4. What follows the hearing is about the takes of the press */

/** What may change between the press and an AI request of its job. */
const CHANGES = {
  'a take he had left out is taken back in': (v) => setMeta(v, v.ids[1], '$.exclude', []),
  'another take came, with words and a yes': (v) => addFile(v, 'new.mp4', { toldReader: 'google', transcript: words('nayi baat jo us waqt nahi thi') }),
  'the words of another take were written anew': (v) => setMeta(v, v.ids[1], '$.transcript.words[1].text', 'gupt'),
  'his answer was taken back and given again': (v) => { keepReader(v.db, v.contentId, 'rules'); keepReader(v.db, v.contentId, 'google'); },
  'he saved another version': (v) => newVersion(v, (pkg) => ({ ...pkg, cover: { text: 'Another cover' } })),
  'the free tier was switched off': (v) => { v.settings = { ...v.settings, ai: { ...v.settings.ai, gemini: { ...v.settings.ai.gemini, freeTier: false } } }; },
};
async function pressedOnFirst(what) {
  const v = free(video('google', 'google'));
  if (what.startsWith('a take he had left out')) await leaveOut(v, v.ids[1], LEFT_OUT);
  assert.equal((await again(v, [v.ids[0]])).status, 202);
  return v;
}

for (const [what, change] of Object.entries(CHANGES)) {
  test(`4. ${what} while the hearing waits: the take is heard, and no AI is asked about the others`, async (t) => {
    const v = await pressedOnFirst(what);
    change(v);
    const { heard, sent, error } = await runNext(t, v);
    assert.deepEqual([heard, sent, error], [['0.mp4'], [], null]);
  });

  test(`4. ${what} while the take is listened to: the same`, async (t) => {
    const v = await pressedOnFirst(what);
    const { heard, sent, error } = await runNext(t, v, { meanwhile: () => change(v) });
    assert.deepEqual([heard, sent, error], [['0.mp4'], [], null]);
  });

  test(`4. ${what} while the first model is busy: no second request`, async (t) => {
    const v = await pressedOnFirst(what);
    const { heard, sent } = await runNext(t, v, { answer: (n) => { if (n === 1) change(v); return busy(); } });
    assert.deepEqual([heard, hostsOf(sent), sent.length], [['0.mp4'], [GOOGLE], 1]);
  });
}

test('4. a hearing that waited since an older app does not say what it was about: the take is heard, and no AI is asked', async (t) => {
  const v = free(video('google', 'google'));
  enqueue(v.db, { type: HEAR, payload: { contentId: v.contentId, again: [v.ids[0]], only: [v.ids[0]] }, idempotencyKey: `takes.transcribe:${v.contentId}`, maxAttempts: 1 });
  const before = currentVersion(v.db, v.contentId).id;
  const { heard, sent, error } = await runNext(t, v);
  assert.deepEqual([heard, sent, error], [['0.mp4'], [], null]);
  assert.notEqual(currentVersion(v.db, v.contentId).id, before, 'the edit is made by the simple rules');
});

/* 5. Exactly the takes he named, and none he left out */

test('5. a take left out after the page was opened, or before: "Write the words again" on it is refused', async () => {
  const v = free(video('google', 'google'));
  const shown = await page(v, HEAR);
  await leaveOut(v, v.ids[1], LEFT_OUT);
  const had = answers(v);
  assert.deepEqual([(await again(v, [v.ids[1]], { shown })).status, hearJobs(v).length, answers(v)], [409, 0, had]);
  const { status, error } = await again(v, [v.ids[1]]);
  assert.deepEqual([status, hearJobs(v).length, answers(v)], [409, 0, had]);
  assert.match(error.message, /left that take out/);
});

test('5. a take left out while its hearing waits is listened to by nobody, here or on Kaggle', async (t) => {
  for (const kaggle of [false, true]) {
    const v = free(video('google', 'google'));
    if (kaggle) v.settings = { ...v.settings, production: { ...v.settings.production, timing: { ...v.settings.production.timing, method: 'auto' } } };
    assert.equal((await again(v, v.ids)).status, 202);
    await leaveOut(v, v.ids[1], LEFT_OUT);
    assert.deepEqual((await runNext(t, v, { kaggle })).heard, ['0.mp4'], `kaggle: ${kaggle}`);
  }
});

test('5. a press that names nothing, or a take that came since, starts no hearing', async () => {
  const v = free(video('google', 'google'));
  const post = (body) => call(v, 'POST', `/api/content/${v.contentId}/takes/transcribe`, body);
  addFile(v, 'new.mp4', {});
  const { asks } = await page(v, HEAR);
  for (const body of [{}, { reader: 'google' }, { asks }, { asks, takeIds: [] }]) assert.deepEqual([(await post(body)).status, hearJobs(v).length], [409, 0], JSON.stringify(Object.keys(body)));
});

test('5. a file that came after the press is not picked up by its job', async (t) => {
  const v = free(video('google', 'google'));
  assert.equal((await again(v, [v.ids[0]])).status, 202);
  addFile(v, 'new.mp4', {});
  assert.deepEqual((await runNext(t, v, { said: { ...SAID, 'new.mp4': SECOND.words } })).heard, ['0.mp4']);
});

/* The fifth review, 1: his "no AI reads them" about a take that is not heard yet */

test('fifth 1. "no AI reads them" about a take without words, stopped, and then the older page that said Google: refused, no yes, nothing heard', async () => {
  const v = free(video('google', 'google'));
  const c = addFile(v, 'c.mp4', {});
  const shown = await page(v, HEAR);
  const first = await again(v, [], { shown, reader: 'none' });
  assert.equal(first.status, 202);
  cancelJob(v.db, first.data.id);
  const second = await again(v, [], { shown });
  assert.deepEqual([second.status, metaOf(v, c).toldReader, metaOf(v, c).toldRev], [409, 'none', 1]);
  assert.deepEqual(hearJobs(v).map((j) => j.status), ['cancelled']);
});

/* The fifth review, 3: a job that waits stays about the takes as they were when it was queued */

const RAAZ = words('aaj raaz ke ek kaam ki baat', 'dukaan ka invoice printer se nikalta hai').words;
const payloadOf = (v, id) => v.db.get('SELECT payload_json AS p FROM jobs WHERE id = ?', id).p;

for (const how of ['cancelled', 'failed']) {
  test(`fifth 3. a press that was ${how} is not started again from the job list: he presses again, and only that is sent`, async (t) => {
    const v = free(video('google', 'google'));
    const [a, b] = v.ids;
    const old = (await again(v, [b])).data.id;
    if (how === 'cancelled') cancelJob(v.db, old); else v.db.run("UPDATE jobs SET status = 'failed' WHERE id = ?", old);
    const next = (await again(v, [a])).data.id;
    assert.throws(() => retryJob(v.db, old), (err) => err.status === 409 && /Your takes/.test(err.message));
    const run = await runNext(t, v, { said: { ...SAID, '0.mp4': RAAZ } });
    assert.deepEqual([run.id, run.heard, hostsOf(run.sent)], [next, ['0.mp4'], [GOOGLE]]);
    assert.equal(claimNext(v.db, 'worker', 60_000, new Date(Date.now() + 1e9), { types: [HEAR] }), null, 'nothing else waits');
    assert.equal((await again(v, [b])).status, 202, 'a new press is taken');
  });
}

for (const state of ['queued', 'paused']) {
  test(`fifth 3. an older press that is ${state} beside a newer one: the newer one changes nothing in it, and it asks no AI`, async (t) => {
    const v = free(video('google', 'google'));
    const [a, b] = v.ids;
    const old = (await again(v, [b])).data.id;
    cancelJob(v.db, old);
    const next = (await again(v, [a])).data.id;
    v.db.run("UPDATE jobs SET status = ?, run_after = '2099-01-01T00:00:00.000Z' WHERE id = ?", state, old); // as an older app may have left it
    const had = payloadOf(v, old);
    const one = await runNext(t, v, { said: { ...SAID, '0.mp4': RAAZ } });
    assert.equal(one.id, next);
    assert.ok(one.sent.some((s) => /raaz/.test(s.body)), 'the newer press is about these words');
    assert.equal(payloadOf(v, old), had);
    v.db.run("UPDATE jobs SET status = 'queued', run_after = '2020-01-01T00:00:00.000Z' WHERE id = ?", old);
    const two = await runNext(t, v, { said: { ...SAID, '0.mp4': RAAZ } });
    assert.deepEqual([two.id, two.heard, two.sent, two.error], [old, ['1.mp4'], [], null]);
  });
}

/** A was just added and waits for its own run; B has words. */
function uploadWaits(t) {
  t.after(offlineModel());
  const v = free(video('google', 'google'));
  const [a, b] = v.ids;
  v.db.run("UPDATE assets SET meta_json = json_remove(meta_json, '$.transcript') WHERE id = ?", a);
  return { v, a, b, chain: queueUploadChain(v.db, v.contentId, { takeId: a }).id };
}

test('fifth 3. his press hears both takes while the run of an added file waits: that run hears nothing more and asks no AI about the new words', async (t) => {
  const { v, a, b, chain } = uploadWaits(t);
  const mine = await again(v, [b], { takeIds: [a] });
  assert.equal(mine.status, 202);
  const said = { '0.mp4': FIRST.words, '1.mp4': RAAZ };
  const one = await runNext(t, v, { said });
  assert.deepEqual([one.id, one.heard.sort()], [mine.data.id, ['0.mp4', '1.mp4']]);
  const two = await runNext(t, v, { said });
  assert.deepEqual([two.id, two.heard, two.sent, two.error], [chain, [], [], null]);
});

test('fifth 3. a run of an added file that has nothing left to hear asks no AI about the other takes', async (t) => {
  const { v, a, chain } = uploadWaits(t);
  await leaveOut(v, a, LEFT_OUT);
  const { id, heard, sent, error } = await runNext(t, v);
  assert.deepEqual([id, heard, sent, error], [chain, [], [], null]);
});

test('the run of an added file that failed can be started again from the job list, and Google is asked about its takes', async (t) => {
  const { v, chain } = uploadWaits(t);
  v.db.run("UPDATE jobs SET status = 'failed' WHERE id = ?", chain);
  retryJob(v.db, chain);
  const { id, heard, sent } = await runNext(t, v);
  assert.deepEqual([id, heard, hostsOf(sent)], [chain, ['0.mp4'], [GOOGLE]]);
});

test('files added one by one, each while the one before is listened to: every run hears its own, and Google is asked about them all at the end', async (t) => {
  t.after(offlineModel());
  const v = free(video());
  const ids = [...v.ids, addFile(v, '2.mp4', {})];
  ids.forEach((id) => v.db.run("UPDATE assets SET content_id = NULL, meta_json = json_set(json_remove(meta_json, '$.transcript'), '$.toldReader', 'google') WHERE id = ?", id));
  const add = (i) => { v.db.run('UPDATE assets SET content_id = ? WHERE id = ?', v.contentId, ids[i]); return queueUploadChain(v.db, v.contentId, { takeId: ids[i] }); };
  const said = { ...SAID, '2.mp4': words('naya maal kal subah aayega').words };
  add(0);
  const answer = () => reply({}); // no busy answer: that would make the app leave the models alone for a while
  const one = await runNext(t, v, { said, answer, meanwhile: () => add(1) });
  const two = await runNext(t, v, { said, answer, meanwhile: () => add(2) });
  const three = await runNext(t, v, { said, answer });
  assert.deepEqual([one.heard, two.heard, three.heard], [['0.mp4'], ['1.mp4'], ['2.mp4']]);
  assert.deepEqual(hostsOf(three.sent), [GOOGLE]);
  assert.ok(three.sent.some((s) => /invoice/.test(s.body) && SECRET.test(s.body) && /maal/.test(s.body)));
});

/* The edit that comes of it: a yes for every take gives an edit with the AI, and it is not lost to the next job */

/** The AI reads what it is sent and keeps every sentence. */
const keepsAll = (_, body) => reply({ fixes: [], sentences: [...new Set(JSON.parse(body).messages.at(-1).content.match(/\bs\d+\b/g))].map((id) => ({ id, use: true })) });
const madeBy = (v) => currentVersion(v.db, v.contentId).package.takePlan?.by;
const takesInEdit = (v) => [...new Set(currentVersion(v.db, v.contentId).package.takePlan.lines.map((l) => l.takeId))].sort();
/** Two takes he said yes to; none has words. `later`: the second one is not in the video yet. */
function noWordsYet(t, { later = false } = {}) {
  t.after(offlineModel());
  const v = free(video('google', 'google'));
  v.ids.forEach((id) => v.db.run("UPDATE assets SET meta_json = json_remove(meta_json, '$.transcript') WHERE id = ?", id));
  if (later) v.db.run('UPDATE assets SET content_id = NULL WHERE id = ?', v.ids[1]);
  return v;
}
const addSecond = (v) => { v.db.run('UPDATE assets SET content_id = ? WHERE id = ?', v.contentId, v.ids[1]); return queueUploadChain(v.db, v.contentId, { takeId: v.ids[1] }); };

test('fifth 3. a file added while his press is listened to: its own run asks about both, and the edit is made with the AI', async (t) => {
  const v = noWordsYet(t, { later: true });
  assert.equal((await again(v, [])).status, 202);
  const one = await runNext(t, v, { answer: keepsAll, meanwhile: () => addSecond(v) });
  const two = await runNext(t, v, { answer: keepsAll });
  assert.deepEqual([one.heard, two.heard, hostsOf(two.sent)], [['0.mp4'], ['1.mp4'], [GOOGLE]]);
  assert.deepEqual([madeBy(v), takesInEdit(v)], [BY_MODEL, [...v.ids].sort()]);
});

test('fifth 3. his press hears the added file before its own run does: the press makes the edit with the AI, and the run leaves it', async (t) => {
  const { v, b, a, chain } = uploadWaits(t);
  assert.equal((await again(v, [b], { takeIds: [a] })).status, 202);
  await runNext(t, v, { answer: keepsAll });
  const made = currentVersion(v.db, v.contentId).id;
  assert.equal(madeBy(v), BY_MODEL);
  const two = await runNext(t, v, { answer: keepsAll });
  assert.deepEqual([two.id, two.heard, two.sent, two.result.unchanged, currentVersion(v.db, v.contentId).id], [chain, [], [], true, made]);
});

test('fifth 3. a run that heard its file but could not make the edit is started again: the file is in the edit, and no AI is asked about it again', async (t) => {
  const v = noWordsYet(t, { later: true });
  queueUploadChain(v.db, v.contentId, { takeId: v.ids[0] });
  await runNext(t, v, { answer: keepsAll });
  assert.equal(madeBy(v), BY_MODEL);
  const { id } = addSecond(v);
  setMeta(v, v.ids[1], '$.transcript', SECOND);
  setMeta(v, v.ids[1], '$.heardAt', new Date(Date.now() + 1000).toISOString());
  v.db.run("UPDATE jobs SET status = 'failed' WHERE id = ?", id);
  retryJob(v.db, id);
  const run = await runNext(t, v, { answer: keepsAll });
  assert.deepEqual([run.id, run.heard, run.sent, run.error], [id, [], [], null]);
  assert.ok(takesInEdit(v).includes(v.ids[1]));
});

/* What must keep working */

test('nothing changed: the take is heard, and Google is asked about every take he was told of, without the one he left out', async (t) => {
  for (const [out, word] of [[false, true], [true, false]]) {
    const v = free(video('google', 'google'));
    if (out) await leaveOut(v, v.ids[1], LEFT_OUT);
    assert.equal((await again(v, [v.ids[0]])).status, 202);
    const { heard, sent, error } = await runNext(t, v);
    assert.deepEqual([heard, hostsOf(sent), error], [['0.mp4'], [GOOGLE], null]);
    assert.ok(sent.every((s) => /invoice/.test(s.body)));
    assert.equal(sent.some((s) => SECRET.test(s.body)), word);
  }
});

test('the words the job found itself, and a spelling put right in them, go on to the question about the meaning', async (t) => {
  const v = free(video('google', 'google'));
  assert.equal((await again(v, v.ids)).status, 202);
  const said = { ...SAID, '0.mp4': words('dukaan ka invoise printer se nikalta hai').words };
  const { heard, sent, error } = await runNext(t, v, { said, answer: (n) => (n === 1 ? reply({ fixes: [{ sentence: 's1', heard: 'invoise', right: 'invoice' }] }) : busy()) });
  assert.deepEqual([heard.sort(), error], [['0.mp4', '1.mp4'], null]);
  assert.match(sent[0].body, /invoise/);
  assert.equal(metaOf(v, v.ids[0]).transcript.words[2].text, 'invoice');
  assert.ok(sent.length > 1, 'the meaning is asked');
  assert.ok(sent.slice(1).every((s) => s.host === GOOGLE && /invoice/.test(s.body) && !/invoise/.test(s.body)));
});

test('a take that says nothing holds the new words of another one back in no way', async (t) => {
  const v = free(video('google', 'google'));
  v.ids.forEach((id) => v.db.run("UPDATE assets SET meta_json = json_remove(meta_json, '$.transcript') WHERE id = ?", id));
  assert.equal((await again(v, [])).status, 202);
  const { heard, sent } = await runNext(t, v, { said: { '0.mp4': FIRST.words } });
  assert.deepEqual([heard, hostsOf(sent)], [['0.mp4', '1.mp4'], [GOOGLE]]);
  assert.ok(sent.every((s) => /invoice/.test(s.body) && !SECRET.test(s.body)));
});

test('a take with only the small model\'s words is in both lists of the page: it is heard once', async (t) => {
  const v = free(video('google', 'google'));
  setMeta(v, v.ids[0], '$.transcript.provenance', { source: 'this PC (Whisper)' });
  setMeta(v, v.ids[0], '$.transcript.source', 'this PC (Whisper)');
  const shown = await page(v, HEAR);
  assert.equal((await again(v, [v.ids[0]], { shown, takeIds: shown.toHear })).status, 202);
  assert.deepEqual((await runNext(t, v)).heard, ['0.mp4']);
});

test('the AI on this PC: the take is heard, and no request leaves', async (t) => {
  const v = free(video('here', 'here'));
  v.settings = { ...v.settings, aiEdit: { ...v.settings.aiEdit, ai: 'local' } };
  assert.equal((await again(v, [v.ids[0]], { reader: 'here' })).status, 202);
  const { heard, sent } = await runNext(t, v);
  assert.deepEqual([heard, sent.filter((s) => !/^(127\.0\.0\.1|localhost)/.test(s.host))], [['0.mp4'], []]);
});

test('files added one after another on the laptop: one run for the batch, and Google is asked about them', async (t) => {
  t.after(offlineModel());
  const v = free(video());
  v.ids.forEach((id) => v.db.run("UPDATE assets SET meta_json = json_set(json_remove(meta_json, '$.transcript'), '$.toldReader', 'google') WHERE id = ?", id));
  v.ids.forEach((takeId) => queueUploadChain(v.db, v.contentId, { takeId }));
  assert.equal(hearJobs(v).length, 1);
  const { heard, sent, error } = await runNext(t, v);
  assert.deepEqual([heard.sort(), hostsOf(sent), error], [['0.mp4', '1.mp4'], [GOOGLE], null]);
  assert.ok(sent.some((s) => /invoice/.test(s.body) && SECRET.test(s.body)));
});

test('a file added while that run works has a run of its own, and Google is asked about all of them then', async (t) => {
  t.after(offlineModel());
  const v = free(video());
  v.ids.forEach((id) => v.db.run("UPDATE assets SET meta_json = json_set(json_remove(meta_json, '$.transcript'), '$.toldReader', 'google') WHERE id = ?", id));
  const [a, b] = v.ids;
  v.db.run('UPDATE assets SET content_id = NULL WHERE id = ?', b); // it comes later
  queueUploadChain(v.db, v.contentId, { takeId: a });
  const one = await runNext(t, v, { meanwhile: () => { v.db.run('UPDATE assets SET content_id = ? WHERE id = ?', v.contentId, b); queueUploadChain(v.db, v.contentId, { takeId: b }); } });
  assert.deepEqual([one.heard, one.error], [['0.mp4'], null]);
  const two = await runNext(t, v);
  assert.deepEqual([two.heard, hostsOf(two.sent), two.error], [['1.mp4'], [GOOGLE], null]);
  assert.ok(two.sent.some((s) => /invoice/.test(s.body) && SECRET.test(s.body)));
});
