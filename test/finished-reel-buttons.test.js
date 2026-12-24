// The buttons around a finished reel: Render retries a waiting copy instead of replacing the video, asks before it does replace it, an
// upload says that it was only saved, and the Comment → DM line leaves the caption alone.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { regenerate } from '../src/content/produce.js';
import { REFUSAL } from '../src/content/edit-propose/policy.js';
import { captionLine } from '../src/community/keyword-dm.js';
import { mayReplace, uploadSaid, REPLACES_FINISHED } from '../public/js/finished-video.js';
import { mayReplace as mayReplaceV2 } from '../public/v2/features/videos/finished.confirm.js';
import { STRINGS } from '../public/v2/strings/en.js';
import { appRender, current, finishedReel, runRenderJob, serve, video, withWords } from './finished-reel-fixture.js';

const source = (file) => fs.readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8');
const copyJob = (w) => w.db.get('SELECT * FROM jobs WHERE idempotency_key = ?', `render:${current(w).id}`);
const renderJobs = (w) => w.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n;
const finishedNow = async (server) => (await server.detail()).json.data.finishedVideo;

test('Render while the finished video still waits for its copy job: that job runs again, no app render is asked for', async (t) => {
  const w = finishedReel('import');
  const server = await serve(t, w);
  await server.put(withWords(w.v1.package, 'New'));
  assert.equal(await finishedNow(server), false, 'nothing would be replaced yet');
  assert.equal(regenerate(w.db, w.id, 'render').id, copyJob(w).id, 'it is still queued');
  w.db.run("UPDATE jobs SET status = 'failed', attempts = 2 WHERE id = ?", copyJob(w).id);
  const again = regenerate(w.db, w.id, 'render');
  assert.deepEqual([again.id, again.status, renderJobs(w)], [copyJob(w).id, 'queued', 1]);
  assert.equal((await runRenderJob(w)).reused, true);
  assert.equal(await finishedNow(server), true);
});

test('Render on a finished video that is there is still his own ask for an app render; other videos are as before', async (t) => {
  const w = finishedReel('import');
  const server = await serve(t, w);
  assert.equal(await finishedNow(server), true);
  const { id } = regenerate(w.db, w.id, 'render');
  assert.equal(JSON.parse(w.db.get('SELECT payload_json FROM jobs WHERE id = ?', id).payload_json).force, true);
  appRender(w);
  assert.equal(await finishedNow(server), false, 'the app render stands in for it');
  const own = video('template');
  assert.equal(await finishedNow(await serve(t, own)), false);
  regenerate(own.db, own.id, 'render');
  assert.equal(renderJobs(own), 1);
});

test('the Comment → DM line makes no version of a finished video, waiting for its copy or not', async (t) => {
  const kdm = { captionCta: 'Comment KEY for the link' };
  const w = finishedReel('import');
  const note = { captionNote: 'Caption unchanged: this is a finished video. Add the line on the Post screen.' };
  const add = (x) => captionLine(x.db, kdm, { ...x.db.get('SELECT * FROM content_items WHERE id = ?', x.id), state: 'scripted' }, x.id);
  assert.deepEqual(add(w), note);
  assert.equal(current(w).id, w.v1.id);
  await (await serve(t, w)).put(withWords(w.v1.package, 'New'));
  const { id } = current(w);
  assert.deepEqual(add(w), note);
  assert.equal(current(w).id, id);
  const own = video('template');
  assert.deepEqual(add(own), {});
  assert.notEqual(current(own).id, own.v1.id);
});

test('an upload for a finished video says it was only saved and gives no advice to render', () => {
  const said = `Saved, not applied. ${REFUSAL.baked}.`;
  assert.equal(uploadSaid({ notApplied: said }, 'audio_narration', 'voice.wav'), said);
  assert.match(uploadSaid({}, 'audio_narration', 'voice.wav'), /Use Regenerate → Render/);
  assert.match(uploadSaid({}, 'screenshot', 'a <b>.png'), /^Uploaded a <b>\.png\./);
  assert.match(source('js/views/studio-editor.js'), /toast\(uploadSaid\(asset, kind, file\.name\)\)/);
});

test('every render button without a question of its own asks before a finished video is replaced, and only then', async () => {
  const words = 'This replaces your finished video with a new one made by the app. Continue?';
  assert.equal(REPLACES_FINISHED, words);
  const asked = [];
  const ask = (answer) => (text) => { asked.push(text); return answer; };
  assert.deepEqual([mayReplace(false, ask(false)), mayReplace(undefined, ask(false)), mayReplace(true, ask(false)), mayReplace(true, ask(true))], [true, true, false, true]);
  assert.deepEqual(asked, [words, words]);
  assert.match(source('js/views/studio.js'), /action === 'render' && !mayReplace\(d\.finishedVideo\)/);
  assert.match(source('js/views/editor-workspace.js'), /if \(!mayReplace\(finishedVideo\)\) return;/);
  assert.match(source('js/views/editor-workspace.js'), /finishedVideo: data\.d\.finishedVideo/);
  const seen = [];
  const dialog = (answer) => async (o) => { seen.push(o); return answer; };
  assert.equal(await mayReplaceV2({ finishedVideo: false }, null, dialog(false)), true);
  assert.equal(await mayReplaceV2({ finishedVideo: true }, null, dialog(false)), false);
  assert.equal(await mayReplaceV2({ finishedVideo: true }, null, dialog(true)), true);
  assert.equal(seen.length, 2);
  assert.equal(seen[0].body, words);
  assert.equal(STRINGS.videos.replacesFinished.body, words);
  assert.match(source('v2/features/videos/videos.route.js'), /'retry-render':.*mayReplace\(st\.detail, b\)/);
});

test('the classic Edit screen shows the notice above its save button for a finished video', () => {
  const view = source('js/views/editor-workspace.js');
  assert.match(view, /data-ew-finished hidden><span>\$\{FINISHED_NOTICE\}<\/span>/);
  assert.match(view, /finished\.hidden = locked \|\| !draftState\?\.finished/);
  assert.equal(view.match(/finished: draft\.bakedWarning === true/g).length, view.match(/stale: Boolean\(draft\.stale\), rev:/g).length, 'wherever the draft state is read');
  assert.equal(source('js/finished-video.js').includes(source('v5/strings/en.js').match(/finishedVideo: '([^']+)'/)[1]), true, 'the same words as v5');
});
