// What the Make panel offers for a line, the server makes: a look that can be chosen there ("Show this line as") is never one whose shot is always refused.
// The real routes (GET .../make, POST .../remake) over a fresh database, with the panel's own code on their answer. No engine, no Kaggle, no page is opened.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { heavyNotMade } from '../public/v5/features/make/board.model.js';
import { headView } from '../public/v5/features/make/make.view.js';
import { looksBarView } from '../public/v5/features/make/looks-bar.view.js';
import { optionTiles, sideButtons } from '../public/v5/features/make/shot.model.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { registerLooks } from '../src/web/api-looks.js';
import { registerLooksMake } from '../src/web/api-looks-make.js';
import { registerShotsMake } from '../src/web/api-shots-make.js';
import { createRouter, fail } from '../src/web/http.js';
import { blockedReason } from '../src/cloud/ai-clips-rules.js';
import { bansOf } from '../src/looks/mix-service.js';
import { mixBlock, newShotBlock, shotBlocks } from '../src/looks/shot-blocks.js';
import { applyPlan, listRows } from '../src/looks/line-looks.js';
import { lineHash, wordsOf } from '../src/looks/text-hash.js';
import { quiet } from './p1b-fixtures.js';
import { FACE, OK_CHECKS, SIGNAL_DEPS, SPLIT, readyClip, setupScript, withShots } from './looks-make-helpers.js';

const TOKEN = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_main' };
const SHOT = 'Close-up of two hands moving paper cards along one fixed line on a wooden desk, step by step';
const OWN = { type: 'media', assetId: 'ast_own1', label: 'Real screenshot' };
const M = STRINGS.make;

async function call(router, method, url, body) {
  const u = new URL(url, 'http://127.0.0.1');
  const { handler, params } = router.match(method, u.pathname);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { viaPhone: false });
  try { await handler(req, res, params, u); } catch (err) { fail(res, err); }
  return reply;
}

/** A scripted video; `scenes` = { id: patch } on the saved script. 3D is switched on with an empty reels folder of its own. */
function setup(t, { scenes = {}, presenter = SPLIT } = {}) {
  const f = setupScript({ presenter, mutate: (p) => withShots(p.scenes.map((s) => s.id), SHOT)({ ...p, scenes: p.scenes.map((s) => ({ ...s, ...scenes[s.id] })) }) });
  const settings = { ...f.settings, engineReels: { ...f.settings.engineReels, enabled: true } };
  const reelsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-offers-'));
  const before = process.env.ASM_REELS_PROJECTS_ROOT; // where the route looks for the reels folder
  process.env.ASM_REELS_PROJECTS_ROOT = reelsRoot;
  t.after(() => {
    if (before === undefined) delete process.env.ASM_REELS_PROJECTS_ROOT;
    else process.env.ASM_REELS_PROJECTS_ROOT = before;
    fs.rmSync(reelsRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });
  const router = createRouter();
  const ctx = { db: f.db, getSettings: () => settings, secrets: TOKEN, log: quiet };
  registerLooks(router, ctx);
  registerShotsMake(router, ctx, registerLooksMake(router, ctx, { checks: () => OK_CHECKS, deps: { ...SIGNAL_DEPS, signals: {} } }));
  const base = `/api/content/${f.item.id}`;
  const panel = async () => fromMake((await call(router, 'GET', `${base}/make`)).body.data, { preflight: { checks: OK_CHECKS } });
  const setLook = (lineId, look) => {
    const { narration } = f.pkg.scenes.find((s) => s.id === lineId);
    const rev = listRows(f.db, f.item.id).find((r) => (r.line_id ?? r.lineId) === lineId)?.rev ?? 0;
    applyPlan(f.db, { contentId: f.item.id, versionId: f.version.id, entries: [{ lineId, look, reason: '', textHash: lineHash(narration), words: wordsOf(narration), rev }], source: 'owner', actor: 'owner', replaceOwner: true });
  };
  return {
    ...f, settings, panel, setLook,
    tile: async (lineId, look) => { const s = await panel(); return optionTiles(s, s.lines.find((l) => l.lineId === lineId)).find((x) => x.key === look); },
    side: async (lineId) => { const s = await panel(); return sideButtons(s, s.lines.find((l) => l.lineId === lineId)); },
    mix: async () => { const { versionId, lines } = await panel(); return call(router, 'POST', `${base}/looks/mix`, { mode: 'mix', versionId, revs: Object.fromEntries(lines.map((l) => [l.lineId, l.rev])) }); },
    make: async (lineId, body = {}) => { const { versionId } = await panel(); return call(router, 'POST', `${base}/shots/${lineId}/remake`, { versionId, ...body }); },
  };
}
const said = (reply) => [reply.status, reply.body.error?.code, reply.body.error?.message];

for (const [name, look] of [['AI clip', 'clip'], ['Real screen', 'screen'], ['3D', '3d']]) {
  test(`${name}: not offered on a line that shows his own media, nor on the opening of a face-first video; the server refuses both`, async (t) => {
    const media = setup(t, { scenes: { s2: { visual: OWN } } });
    const opening = setup(t, { presenter: FACE });
    for (const [f, lineId, why] of [[media, 's2', /own media/], [opening, 's1', /opening, where your face comes first/]]) {
      const refused = said(await f.make(lineId, { look }));
      assert.deepEqual(refused.slice(0, 2), [409, 'look_unsupported']);
      const tile = await f.tile(lineId, look);
      assert.deepEqual([tile.disabled, tile.dim], [true, true], `${look} on ${lineId}`);
      assert.match(tile.reason, why);
    }
    assert.equal((await media.tile('s2', 'text')).disabled, false, 'a Text card is not stopped there');
  });
}

test('AI clip: not offered for a third line; the two that have it keep it', async (t) => {
  const f = setup(t);
  for (const id of ['s2', 's3']) { readyClip(f, id); f.setLook(id, 'clip'); }
  assert.deepEqual(said(await f.make('s4', { look: 'clip' })).slice(0, 2), [409, 'clip_limit']);
  const third = await f.tile('s4', 'clip');
  assert.deepEqual([third.disabled, third.reason], [true, M.twoClips]);
  assert.equal((await f.tile('s2', 'clip')).disabled, false);
});

test('AI clip: not offered on the shot that opens any video, nor on a demo step; "Make" is off when the line has it; the server refuses both', async (t) => {
  const f = setup(t, { scenes: { s3: { role: 'demo' } } });
  for (const [lineId, why] of [['s1', /^Shot 1 opens the video, and an AI clip never does\./], ['s3', /^Shot 3 is a demo step and must show the real thing/]]) {
    assert.deepEqual(said(await f.make(lineId, { look: 'clip' })).slice(0, 2), [409, 'look_unsupported'], lineId);
    const tile = await f.tile(lineId, 'clip');
    assert.equal(tile.disabled, true, lineId);
    assert.match(tile.reason, why);
    f.setLook(lineId, 'clip');
    const { remake } = await f.side(lineId);
    assert.equal(remake.disabled, true, lineId);
    assert.match(remake.reason, why);
  }
});

test('AI clip: one that is made already can be chosen on the first shot (the video plays it there); only a new one is stopped', async (t) => {
  const f = setup(t);
  readyClip(f, 's1');
  assert.equal((await f.tile('s1', 'clip')).disabled, false);
  f.setLook('s1', 'clip');
  const s = await f.panel();
  assert.equal(s.lines[0].block, null, 'Next: Check is not stopped');
  assert.equal((await f.side('s1')).remake.disabled, true, 'made again: refused by the server');
  assert.equal(said(await f.make('s1', { look: 'clip' }))[1], 'look_unsupported');
});

test('the clip rule is the clip maker\'s own, for every line', (t) => {
  const f = setup(t, { scenes: { s3: { role: 'demo' }, s4: { visual: OWN } } });
  const blocks = shotBlocks(f.pkg, f.settings);
  f.pkg.scenes.forEach((s, i) => assert.equal(newShotBlock(f.pkg, blocks, s.id, 'clip') !== null, Boolean(blockedReason(s, i, { preview: true })), s.id));
});

test('"Mix looks for me" never plans a look that could not be made there', (t) => {
  const f = setup(t, { scenes: { s2: { visual: OWN }, s3: { role: 'demo' } } });
  const blocks = shotBlocks(f.pkg, f.settings);
  const bans = (id) => bansOf(f.pkg.scenes.find((s) => s.id === id), [], (look) => mixBlock(f.pkg, blocks, id, look) !== null);
  assert.ok(bans('s1').includes('clip'));
  for (const look of ['clip', 'screen', '3d']) assert.ok(bans('s2').includes(look), look);
  assert.ok(bans('s3').includes('clip'));
  assert.equal(bans('s4').includes('clip'), false);
});

test('"Make the rest" leaves out every line whose shot can only be refused', async (t) => {
  const f = setup(t, { scenes: { s2: { narration: 'aaj hum kuch naya seekhenge aur phir dekhenge' } } });
  f.setLook('s1', 'clip');
  f.setLook('s2', '3d');
  f.setLook('s3', 'clip');
  assert.deepEqual(heavyNotMade(await f.panel()).map((l) => l.lineId ?? l), ['s3']);
});

test('3D on a line with no object and no name: "Make" is off and says why; with Repair it can be made', async (t) => {
  const f = setup(t, { scenes: { s2: { narration: 'aaj hum kuch naya seekhenge aur phir dekhenge' } } });
  f.setLook('s2', '3d');
  assert.deepEqual(said(await f.make('s2')), [422, 'validation_failed', 'This line has no word for a 3D title.']);
  const { remake } = await f.side('s2');
  assert.deepEqual([remake.disabled, remake.reason], [true, M.nothing3d]);
  assert.equal((await f.make('s2', { action: 'repair' })).status, 202);
});

test('AI clip: a line whose own clip is made may take it back while only used clips stand elsewhere; with two others showing one it says to change one of them', async (t) => {
  const f = setup(t);
  for (const id of ['s2', 's3', 's4']) readyClip(f, id);
  f.setLook('s2', 'clip');
  f.setLook('s4', 'text');
  assert.equal((await f.tile('s4', 'clip')).disabled, false, 'one other line has the look');
  f.setLook('s3', 'clip');
  const tile = await f.tile('s4', 'clip');
  assert.deepEqual([tile.disabled, tile.reason, tile.fix], [true, M.twoPicks, M.twoPicksFix], 'three would stop Next: Check');
});

test('AI clip: two others that only have the look are not said to have used the clips', async (t) => {
  const f = setup(t);
  f.setLook('s2', 'clip');
  f.setLook('s3', 'clip');
  const tile = await f.tile('s4', 'clip');
  assert.deepEqual([tile.disabled, tile.reason, tile.fix], [true, M.twoPicks, M.twoPicksFix]);
});

test('AI clip: one that is made on the first shot says that it stays, not that a clip never opens the video', async (t) => {
  const f = setup(t);
  readyClip(f, 's1');
  f.setLook('s1', 'clip');
  const { remake } = await f.side('s1');
  assert.deepEqual([remake.disabled, remake.reason], [true, M.clipStays]);
});

test('AI clip: one the video shows already on the first shot, with no run of this version, stays too and can be chosen again', async (t) => {
  const f = setup(t, { scenes: { s1: { broll: { kind: 'ai', assetId: 'ast_clip1' } } } });
  f.setLook('s1', 'clip');
  const { remake } = await f.side('s1');
  assert.deepEqual([remake.disabled, remake.reason], [true, M.clipStays]);
  f.setLook('s1', 'text');
  assert.equal((await f.tile('s1', 'clip')).disabled, false);
});

test('"Mix looks for me", over its route: with the clips of two lines used, no other line gets one; a clip he chose counts too', async (t) => {
  for (const [used, chosen] of [[['s2', 's4'], []], [['s2', 's3'], []], [['s2'], ['s3']], [[], ['s2', 's3']], [['s2'], []], [[], []]]) {
    const f = setup(t);
    used.forEach((id) => readyClip(f, id));
    chosen.forEach((id) => f.setLook(id, 'clip'));
    const { status, body } = await f.mix();
    assert.equal(status, 201, JSON.stringify(body));
    const clips = body.data.lines.filter((l) => l.look === 'clip').map((l) => l.lineId);
    if (used.length + chosen.length < 2) assert.deepEqual(clips, ['s3'], 'there is room for one');
    const all = new Set([...used, ...clips]);
    assert.ok(all.size <= 2, `used ${used}, chosen ${chosen}: ${[...all]}`);
  }
});

test('"Make the rest" makes a 3D line with nothing to show once he chose Repair for it', async (t) => {
  const f = setup(t, { scenes: { s2: { narration: 'aaj hum kuch naya seekhenge aur phir dekhenge' } } });
  f.setLook('s2', '3d');
  const s = await f.panel();
  assert.deepEqual(heavyNotMade(s), []);
  assert.deepEqual(heavyNotMade(s, { s2: 'word' }), []);
  assert.deepEqual(heavyNotMade(s, { s2: 'repair' }).map((c) => c.lineId), ['s2']);
  const button = (ui) => /data-act="rest"/.test(String(headView(s, ui)));
  assert.deepEqual([button({}), button({ threeAction: { s2: 'repair' } })], [false, true]);
});

test('"One look for all" does not offer Real screen when no web page says any line', async (t) => {
  const f = setup(t);
  const s = await f.panel();
  assert.ok(s.lines.every((l) => l.noPage), 'no source of this video has saved page text');
  const offered = (lines) => /data-one="screen"(?![^>]*disabled)/.test(String(looksBarView({ ...s, lines }, { oneOpen: true })));
  assert.equal(offered(s.lines), false);
  assert.equal(offered(s.lines.map((l, i) => ({ ...l, noPage: i > 0 }))), true, 'one line has a page');
});

test('Real screen on a video whose sources have no saved page text: no line is offered it', async (t) => {
  const f = setup(t);
  f.db.run('DELETE FROM evidence');
  const tile = await f.tile('s2', 'screen');
  assert.deepEqual([tile.disabled, tile.reason], [true, M.noPage]);
});

test('what is offered on a plain line is made', async (t) => {
  const f = setup(t);
  for (const look of ['face', 'text', 'clip', '3d']) {
    const tile = await f.tile('s2', look);
    assert.equal(tile.disabled, false, `${look}: ${tile.reason}`);
    const { status, body } = await f.make('s2', { look });
    assert.ok([200, 202].includes(status), `${look}: ${JSON.stringify(body)}`);
  }
});
