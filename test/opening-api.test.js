// GET /api/content/:id/editor/openings: the openings he can choose from, each as the command would make it. Read only. The plan is the join's own, made for one of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { TALK, openingsRoute, scriptShop, shop, withDraft } from './opening-helpers.js';
import { addFile } from './over-words-fixture.js';
import { planned } from './real-clock-helpers.js';
import { createRecording } from '../src/content/recording-start.js';

const keysOf = (body) => body.data.openings.map((o) => o.key);

test('the list: the video as it is, straight in and the result first, with the command of each', async () => {
  const v = shop();
  const { rev } = v.draft();
  const { status, body } = await openingsRoute(v)(`?rev=${rev}`);
  assert.equal(status, 200);
  const [asis, straight, result] = body.data.openings;
  assert.deepEqual(keysOf(body), ['asis', 'straight', 'result']);
  assert.deepEqual([body.data.rev, body.data.refused], [rev, null]);
  assert.deepEqual(asis, { key: 'asis', lineId: null, words: 'Namaste dosto, meri dukaan ka hisaab roz gadbad hota tha.', why: null, advice: ['greeting', 'long'], left: null, plan: null, command: null });
  assert.deepEqual(straight, { key: 'straight', lineId: null, words: 'meri dukaan ka hisaab roz gadbad hota tha.', why: null, advice: [], left: null, plan: null, command: { type: 'opening.use', kind: 'straight', lineId: v.idOf('namaste') } });
  const lineId = v.idOf('yeh dekho');
  const greeting = { words: 'Namaste dosto,', why: null, command: { type: 'opening.use', kind: 'result', lineId, skipGreeting: true }, plan: null, left: null, until: null }; // opening-greeting.test.js
  assert.deepEqual(result, { key: 'result', lineId, words: 'yeh dekho poora hisaab ek minute mein ban gaya.', why: 'result', advice: ['long'], left: null, plan: null, command: { type: 'opening.use', kind: 'result', lineId }, greeting });
  assert.deepEqual(v.draft().rev, rev, 'looking changes nothing');
});

test('the plan of one opening is the join of the video that opens so, under the names of the draft, with the join it leaves behind', async () => {
  const v = shop();
  const { rev } = v.draft();
  const ask = openingsRoute(v);
  const draftText = Object.fromEntries(v.pkg().takePlan.lines.map((l) => [l.id, l.text]));
  for (const [query, key, start] of [['&plan=asis', 'asis', 'namaste'], ['&plan=straight', 'straight', 'namaste'], ['&plan=result', 'result', 'yeh dekho'], [`&line=${v.idOf('chai')}`, 'own', 'chai']]) {
    const { body: { data } } = await ask(`?rev=${rev}${query}`);
    const opening = data.openings.find((o) => o.key === key);
    assert.deepEqual(data.openings.filter((o) => o.plan).map((o) => o.key), [key], 'only the one that was asked for');
    const next = shop();
    if (opening.command) next.send({ ...opening.command, lineId: next.idOf(start) });
    const { edit } = await planned(next, next.pkg());
    assert.equal(opening.plan.seconds, edit.seconds, `${key}: the plan is what the video will be`);
    assert.deepEqual(opening.plan.lines.map((l) => [draftText[l.id], l.start, l.end]), edit.lines.map((l) => [l.text, l.start, l.end]), `${key}: every sentence under its name in the draft`);
    assert.ok(draftText[opening.plan.lines[0].id].toLowerCase().startsWith(start));
    assert.deepEqual(Object.keys(opening.plan).sort(), ['coldOpen', 'lines', 'pace', 'pieces', 'seconds', 'takes']);
    const after = { result: 'chai', own: 'naya' }[key];
    if (after) {
      const at = opening.plan.lines.find((l) => l.id === v.idOf(after)).start;
      assert.ok(opening.left > 0 && opening.left <= at && at - opening.left < 1, `${key}: just before the sentence that stood after it`);
    } else assert.equal(opening.left, null);
  }
});

test('the last sentence of the video leaves no join behind', async () => {
  const v = shop();
  const { body: { data } } = await openingsRoute(v)(`?rev=${v.draft().rev}&line=${v.idOf('naya')}`);
  assert.equal(data.openings.at(-1).key, 'own');
  assert.equal(data.openings.at(-1).left, null);
});

test('a sentence that cannot go first is told in one sentence, and the other openings stay', async () => {
  const v = shop();
  const ask = openingsRoute(v);
  const first = await ask(`?rev=${v.draft().rev}&line=${v.idOf('namaste')}`);
  assert.deepEqual(first.body.data.refused, { code: 'first', message: 'This sentence opens your video already.' });
  assert.deepEqual(keysOf(first.body), ['asis', 'straight', 'result']);
  v.send({ type: 'line.decision', lineId: v.idOf('chai'), decision: 'drop' });
  const cut = await ask(`?rev=${v.draft().rev}&line=${v.idOf('chai')}`);
  assert.equal(cut.body.data.refused.code, 'cut');
  assert.equal((await ask(`?rev=${v.draft().rev}&line=nobody:9`)).status, 404);
});

test('nothing stands out: the video as it is, and he can choose himself', async () => {
  const v = shop([['meri dukaan ka hisaab roz hota tha', 'printer subah chalta tha', 'grahak bahar khade rehte'], TALK[1].filter((s) => !s.startsWith('yeh'))]);
  const { body: { data } } = await openingsRoute(v)(`?rev=${v.draft().rev}`);
  assert.deepEqual(data.openings.map((o) => o.key), ['asis']);
  assert.deepEqual(data.refused, { code: 'none', message: 'No other sentence stands out. You can choose one yourself.' });
});

test('a clip that opens the video covers his first sentence: every opening says so, and its plan has the seconds', async () => {
  const v = scriptShop((pkg) => ({ ...pkg, coldOpen: { sceneId: 'how' }, scenes: pkg.scenes.map((s) => (s.id === 'how' ? { ...s, broll: { kind: 'stock', assetId: 'ast_cold' } } : s)) }));
  addFile(v.db, v.id, 'ast_cold', 'stock_video', { seconds: 10 });
  const { body: { data } } = await openingsRoute(v)(`?rev=${v.draft().rev}&plan=result`);
  assert.deepEqual(data.openings.map((o) => [o.key, o.advice.includes('hidden')]), [['asis', true], ['result', true]]);
  assert.ok(data.openings[1].plan.coldOpen > 0);
  assert.deepEqual([data.openings[1].why, data.openings[1].words], ['number', 'This small tool saved ₹300 on the first day.']);
});

test('a video of another kind: no openings, and why', async () => {
  const v = scriptShop((pkg) => pkg);
  const { rev } = v.draft();
  const row = JSON.parse(v.db.get('SELECT project_json FROM edit_drafts WHERE content_id = ?', v.id).project_json);
  const withPackage = (change) => v.db.run('UPDATE edit_drafts SET project_json = ? WHERE content_id = ?', JSON.stringify({ package: change(structuredClone(row.package)) }), v.id);
  const codeOf = async () => { const { body } = await openingsRoute(v)(`?rev=${rev}`); return [body.data.openings.length, body.data.refused?.code]; };
  withPackage((pkg) => ({ ...pkg, takePlan: { ...pkg.takePlan, engine: undefined } }));
  assert.deepEqual(await codeOf(), [0, 'lines']);
  withPackage((pkg) => ({ ...pkg, takePlan: { ...pkg.takePlan, lines: pkg.takePlan.lines.map((l, i) => (i === 3 ? { ...l, status: 'missing' } : l)) } }));
  assert.deepEqual(await codeOf(), [0, 'missing']);
  withPackage((pkg) => ({ ...pkg, presenter: { ...pkg.presenter, assetId: addFile(v.db, v.id, 'ast_whole', 'presenter_video', { seconds: 60 }) } }));
  assert.deepEqual(await codeOf(), [0, 'video']);
});

test('an older revision, a wrong one and an unknown opening are refused', async () => {
  const v = shop();
  const { rev } = v.draft();
  const ask = openingsRoute(v);
  v.send({ type: 'pace.set', speed: 1.05 });
  assert.equal((await ask(`?rev=${rev}`)).status, 409);
  for (const query of ['', '?rev=', '?rev=-1', '?rev=x', `?rev=${rev + 1}&plan=own`]) assert.equal((await ask(query)).status, 422, query);
  assert.equal((await ask(`?rev=${rev + 1}`, 'nothing')).status, 404);
});

test('a recording that waits for its first edit has no openings yet', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId: id } = createRecording(db, settings, { title: 'My shop' });
  const v = withDraft({ db, settings, id, said: {} });
  const { status, body: { data } } = await openingsRoute(v)(`?rev=${v.draft().rev}`);
  assert.equal(status, 200);
  assert.deepEqual([data.openings, data.refused.code], [[], 'firstEdit']);
  assert.throws(() => v.send({ type: 'opening.use', kind: 'own', lineId: 'p1:1' }), /first edit comes first/);
});
