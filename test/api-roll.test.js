// What the Edit screen needs for a video made of several takes: the takes as one file (`roll` beside the takes), and
// one route that changes several takes in one step, with one Undo. Made-up words and small made videos only.
import { freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { paths } from '../src/config.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerTakes } from '../src/web/api-takes.js';
import { registerEditor } from '../src/web/api-editor.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { removeProxy, requestProxy, resetProxyQueue } from '../src/media/take-proxy.js';
import { resetRollQueue } from '../src/media/take-roll.js';
import { addTake } from './first-edit-db-helpers.js';

const FIRST = ['aaj dukaan ke ek kaam ki baat', 'dukaan ka invoice printer se nikalta hai'];
const SECOND = ['grahak ko paisa wapas turant milta', 'agle hafte phir milenge dosto'];

async function call(router, method, url, body = null) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match(method, u.pathname);
  assert.ok(route, `no route for ${method} ${u.pathname}`);
  const reply = {};
  const res = { setHeader() {}, writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  req.headers = { 'content-type': 'application/json' };
  try {
    await route.handler(req, res, route.params, u);
  } catch (err) {
    fail(res, err);
  }
  return reply;
}

async function video(...takes) {
  resetProxyQueue();
  resetRollQueue();
  const db = freshDb();
  const settings = settingsFor(db, { aiEdit: { firstEdit: 'all' } });
  const { contentId } = createRecording(db, settings, { title: 'Dukaan in one minute', language: 'hinglish' });
  fs.mkdirSync(paths.uploads, { recursive: true });
  const ids = [];
  for (const sentences of takes) {
    const id = addTake(db, contentId, sentences);
    await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=64x112:rate=30:duration=1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(paths.uploads, `${id}.mp4`)]);
    ids.push(id);
  }
  startRecordingEdit(db, contentId);
  const router = createRouter();
  registerTakes(router, { db, secrets: { has: () => false, get: async () => null }, getSettings: () => settings });
  registerEditor(router, { db, getSettings: () => settings });
  const at = `/api/content/${contentId}`;
  return { db, ids, contentId, router, takes: () => call(router, 'GET', `${at}/takes`), draft: () => call(router, 'GET', `${at}/editor`), post: (end, body) => call(router, 'POST', `${at}/editor/${end}`, body) };
}

/** One word cut inside the first kept line of a take, as the screen sends it. */
function cutIn(v, project, takeId) {
  const line = project.package.takePlan.lines.find((l) => l.takeId === takeId && l.status === 'kept');
  const words = JSON.parse(v.db.get('SELECT meta_json FROM assets WHERE id = ?', takeId).meta_json).transcript.words;
  const second = words.findIndex((w) => Math.abs(w.start - line.start) < 0.001) + 1;
  return { type: 'words.cut', takeId, ranges: [{ firstWord: second, lastWord: second }], cut: true };
}

test('the takes route gives the takes as one file only when the lines come from more than one', async () => {
  const one = await video(FIRST);
  const two = await video(FIRST, SECOND);
  try {
    assert.equal('roll' in (await one.takes()).body.data, false, 'one take: as before');
    const first = (await two.takes()).body.data.roll;
    assert.deepEqual(first, { state: 'making', takes: [] });
    await requestProxy.idle();
    const { roll } = (await two.takes()).body.data;
    assert.equal(roll.state, 'ready');
    assert.match(roll.url, /^\/files\/media\/take-proxies\/roll-[\w-]+\.mp4$/);
    assert.equal(typeof roll.key, 'string');
    assert.deepEqual(roll.takes.map((t) => t.id), two.ids);
    assert.ok(roll.takes[1].from > 0.9 && roll.takes.every((t) => t.seconds === 1), JSON.stringify(roll.takes));
    assert.doesNotMatch(JSON.stringify(roll), /[A-Za-z]:\\|uploads/, 'no folder of this PC');
  } finally {
    for (const id of [...one.ids, ...two.ids]) removeProxy(id);
    one.db.close();
    two.db.close();
  }
});

test('a cut over two takes is one step: all or nothing, and one Undo takes both back', async () => {
  const v = await video(FIRST, SECOND);
  try {
    const { rev, project } = (await v.draft()).body.data;
    const commands = v.ids.map((id) => cutIn(v, project, id));
    const bad = await v.post('commands', { rev, commands: [commands[0], { ...commands[1], ranges: [{ firstWord: 900, lastWord: 900 }] }] });
    assert.equal(bad.status >= 400, true);
    assert.match(bad.body.error.message, /2 of 2/);
    assert.equal((await v.draft()).body.data.rev, rev, 'nothing was written');
    const other = await v.post('commands', { rev, commands: [{ type: 'pace.set', speed: 1.02 }] });
    assert.match(other.body.error.message, /Only cuts, takes, inserts, captions, effects and speeds/);
    assert.equal((await v.post('commands', { rev, commands: Array.from({ length: 13 }, () => commands[0]) })).status >= 400, true, 'at most 12');

    const done = (await v.post('commands', { rev, commands })).body.data;
    assert.deepEqual(done.project.package.takePlan.wordCuts.map((c) => c.takeId), v.ids);
    assert.equal(done.history.length, 1, 'one history entry');
    const back = (await v.post('undo', { rev: done.rev })).body.data;
    assert.equal(back.project.package.takePlan.wordCuts, undefined, 'one Undo takes both back');

    // an answer to the first edit's question: some lines leave, others are kept, in one step
    const [out, stays] = back.project.package.takePlan.lines.filter((l) => l.takeId === v.ids[0]).map((l) => l.id);
    const answer = (await v.post('commands', { rev: back.rev, commands: [{ type: 'lines.decision', lineIds: [out], decision: 'drop' }, { type: 'lines.decision', lineIds: [stays], decision: null }] })).body.data;
    assert.equal(answer.project.package.takePlan.lines.find((l) => l.id === out).status, 'dropped');
    assert.equal(answer.history.length, 1);
  } finally {
    for (const id of v.ids) removeProxy(id);
    v.db.close();
  }
});
