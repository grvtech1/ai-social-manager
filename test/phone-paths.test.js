// The phone reads one video without any path of the laptop's disk in it; the laptop still gets them. Made-up data only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { call } from './files-fixture.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRouter } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';
import { paths } from '../src/config.js';

test('GET /api/content/:id: render and export folders reach the laptop only', async () => {
  const db = freshDb('phone-paths');
  const settings = settingsFor(db);
  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: 'ai-in-30', pillar: 'tutorial' });
  const version = addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  const { renderId, video } = await fakeRenderAndQc(db, item.id, version.id, { checks: [] });
  db.run('UPDATE renders SET cover_path = ?, srt_path = ?, vtt_path = ?, ass_path = ? WHERE id = ?', `${video}.jpg`, `${video}.srt`, `${video}.vtt`, `${video}.ass`, renderId);
  db.run("INSERT INTO exports (id, content_id, version_id, dir_path, manifest_json, created_at) VALUES ('exp_1', ?, ?, ?, '{}', datetime('now'))", item.id, version.id, paths.exports);
  const router = createRouter();
  registerContent(router, { db, getSettings: () => settings, secrets: { has: () => false, get: () => null } });
  const read = (viaPhone) => call(router, 'GET', `/api/content/${item.id}`, undefined, { viaPhone });
  const laptop = (await read(false)).data;
  assert.equal(laptop.render.video_path, video);
  assert.equal(laptop.exports[0].dir_path, paths.exports);
  const phone = (await read(true)).data;
  for (const field of ['dir', 'video_path', 'cover_path', 'srt_path', 'vtt_path', 'ass_path']) assert.equal(phone.render[field], undefined, field);
  assert.equal(phone.exports[0].dir_path, undefined);
  assert.equal(phone.exports[0].id, 'exp_1');
  assert.equal(phone.urls.video, laptop.urls.video, 'the video still plays');
  assert.ok(!JSON.stringify(phone).includes(JSON.stringify(paths.data).slice(1, -1)), 'no folder of the laptop anywhere in the answer');
});
