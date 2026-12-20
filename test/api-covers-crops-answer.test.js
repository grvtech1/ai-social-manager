// P09 step 4: GET /api/renders/:id/covers passes a crops run's `crop` name and `checks` through (so the v5 Post screen can show the
// results in words), and keeps such a run `reusable`. A run made before crops has neither key: its answer is exactly today's.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb } from './helpers.js';
import { paths, ensureDataDirs } from '../src/config.js';
import { createContentItem } from '../src/content/store.js';
import { newId, nowIso } from '../src/core/util.js';
import { registerCovers } from '../src/web/api-covers.js';

const RUN = '20261220T100000Z';
const OLD = '20261101T100000Z';
const CHECKS = { eyes: { state: 'open', eyesOpen: 0.9, text: 'Eyes checked: open.' }, number: { state: 'ok', figure: '12', text: 'Number checked: 12 is readable.' } };

function setup() {
  ensureDataDirs();
  const db = freshDb();
  const item = createContentItem(db, { title: 'Crops answer', series: 'x', pillar: 'tutorial' });
  const renderId = newId('rnd');
  const dir = path.join(paths.media, item.id, renderId);
  fs.mkdirSync(dir, { recursive: true });
  db.run(`INSERT INTO renders (id, content_id, version_id, status, dir, video_path, tts_provider, created_at, finished_at) VALUES (?, ?, ?, 'succeeded', ?, ?, 'upload', ?, ?)`,
    renderId, item.id, newId('ver'), dir, path.join(dir, 'final.mp4'), nowIso(), nowIso());
  const write = (run, manifest) => {
    fs.mkdirSync(path.join(dir, 'covers', run), { recursive: true });
    fs.writeFileSync(path.join(dir, 'covers', run, 'covers.json'), JSON.stringify({ run, line: 'Twelve things', ...manifest }));
  };
  const frames = [{ n: 1, t: 3, still: `${RUN}/frame-1.png` }];
  write(RUN, { frames, candidates: [{ id: '1A', look: 'bold', file: 'cover-1A-bold.png', t: 3, issues: [], crop: 'close', checks: CHECKS }] });
  write(OLD, { frames: [], candidates: [{ id: '1A', look: 'pro', file: 'cover-1A-pro.png', t: 3, issues: [] }] });
  const handlers = {};
  registerCovers({ get: (p, h) => { handlers[p] = h; }, post() {}, put() {}, del() {} }, { db, getSettings: () => ({ imagePosts: { designTools: true } }) });
  const get = () => new Promise((resolve, reject) => {
    const res = { writeHead() {}, end: (b) => resolve(JSON.parse(b).data) };
    Promise.resolve(handlers['/api/renders/:id/covers']({}, res, { id: renderId })).catch(reject);
  });
  return { get };
}

test('a crops run answers with each candidate\'s crop name and checks, and stays reusable', async () => {
  const answer = await setup().get();
  const crops = answer.runs.find((r) => r.run === RUN);
  assert.equal(crops.reusable, true);
  assert.equal(crops.candidates[0].crop, 'close');
  assert.deepEqual(crops.candidates[0].checks, CHECKS);
});

test('guard (green before and after): a run with no crops has exactly today\'s candidate keys', async () => {
  const answer = await setup().get();
  const old = answer.runs.find((r) => r.run === OLD);
  assert.deepEqual(Object.keys(old.candidates[0]).sort(), ['edgesUrl', 'id', 'issues', 'look', 't', 'url']);
  assert.equal(old.reusable, false);
});
