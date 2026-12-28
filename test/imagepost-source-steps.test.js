// A news post is held because a page it is based on changed or is gone. The app keeps such a source marked until he says otherwise, so a new
// approval alone never helps: the note says what to do, with the names that stand on the screens, and doing it lets the post go out.
// The sources are read by the app's own check (recheckEvidence); the pages and Instagram are fakes, nothing reaches the internet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, settingsFor } from './helpers.js';
import { addApprovedPost } from './fb-post-helpers.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { publishImagePostInstagram } from '../src/imageposts/jobs.js';
import { approveImagePost, getImagePost } from '../src/imageposts/store.js';
import { insertEvidence, setEvidenceStatus } from '../src/research/evidence.js';
import { heuristicExtract } from '../src/research/extract.js';
import { transport } from '../src/research/fetch.js';
import { placeNames } from '../public/v5/core/place-names.js';
import { pictureModel } from '../public/v5/features/pictures/picture.model.js';
import { IDEAS } from '../public/v5/strings/en.ideas.js';
import { plainError } from '../public/js/plain-errors.js';

const PAGE = 'The new model costs 44 dollars a month and can read long documents in one go. It is out today in every country, the company says.';
const OTHER = 'The new model costs 79 dollars a month from now on, and it was taken back in most countries after many complaints about wrong answers.';

async function world(t) {
  const db = freshDb('source-steps');
  t.after(() => db.close());
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'instagram', { status: 'connected', account_id: '17840000', account_name: 'test', scopes: ['instagram_business_content_publish'], token_expires_at: null, last_error: null });
  const item = { url: 'https://93.184.216.34/news', title: 'The new model costs 44 dollars', publisher: 'Example', trust_tier: 'primary', summary: PAGE, content_hash: 'as-captured' };
  const evidence = insertEvidence(db, item, heuristicExtract(item)).id;
  db.run('UPDATE evidence SET excerpt = ?, claims_json = ? WHERE id = ?', PAGE, JSON.stringify([{ text: item.title, type: 'vendor_claim' }]), evidence);
  const post = await addApprovedPost(db);
  const sources = [{ id: 's1', url: item.url, publisher: 'Example', title: 'A page', evidenceId: evidence }];
  db.run("UPDATE image_posts SET kind = 'news', spec_json = ? WHERE id = ?", JSON.stringify({ ...post.spec, kind: 'news', sources }), post.id);
  const web = { body: PAGE, status: 200, sent: 0 };
  t.mock.method(transport, 'get', async () => new Response(`<html><head><title>News</title></head><body><main>${web.body}</main></body></html>`, { status: web.status }));
  const json = (body) => new Response(JSON.stringify(body), { status: 200 });
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const { host, pathname } = new URL(url);
    if (host !== 'graph.instagram.com') throw new Error(`test: no network (${host})`);
    if (pathname.endsWith('/media_publish')) { web.sent += 1; return json({ id: 'media1' }); }
    if (options.method === 'POST') return json({ id: options.body.get('media_type') === 'CAROUSEL' ? 'car' : 'item' });
    if (pathname.endsWith('/content_publishing_limit')) return json({ data: [] });
    return json(pathname.endsWith('/media1') ? { id: 'media1', permalink: 'https://www.instagram.com/p/TEST1/' } : { status_code: 'FINISHED' });
  });
  const publish = () => publishImagePostInstagram({ db, settings, postId: post.id, secrets: { has: () => false, get: async () => null }, origin: 'https://laptop.example.net', wait: async () => {}, getToken: async () => ({ access_token: 'tok', user_id: '17840000' }) });
  const get = () => getImagePost(db, post.id);
  /** Publish is held; what the post then says. */
  const held = async () => { await assert.rejects(publish(), /^AppError: Held:/); assert.equal(get().state, 'review'); assert.equal(web.sent, 0); return get().lastError; };
  return { db, evidence, web, publish, held, get, approve: () => approveImagePost(db, post.id), say: (status) => setEvidenceStatus(db, evidence, status, '') };
}

test('a changed page: approving again is not enough, the note says what is, and then the post goes out', async (t) => {
  const w = await world(t);
  w.web.body = OTHER;
  const note = await w.held();
  assert.match(note, /^Held: 1 source page\(s\) changed\. Nothing was sent\. .*fix the slides.*"Flag…".*"active".*approve again.*\.$/);
  await w.approve();
  assert.equal(await w.held(), note, 'the same page, read again, is still marked');
  w.say('active');
  await w.approve();
  await w.publish();
  assert.equal(w.web.sent, 1);
});

test('a page that is gone: no mark helps, the note says that the source must be replaced', async (t) => {
  const w = await world(t);
  w.web.status = 404;
  const note = await w.held();
  assert.match(note, /^Held: 1 source page\(s\) no longer online\. Nothing was sent\. .*Add another page.*new post.*\.$/);
  assert.doesNotMatch(note, /approve again|Flag…/);
  w.say('active');
  await w.approve();
  assert.equal(await w.held(), note);
});

test('a page that was gone and is back: it only has to be marked as fine again', async (t) => {
  const w = await world(t);
  w.say('retracted');
  assert.match(await w.held(), /^Held: 1 source page\(s\) changed\. .*"Flag…"/);
  w.say('active');
  await w.approve();
  await w.publish();
  assert.equal(w.web.sent, 1);
});

test('the names in the note stand on the screens of each look', async (t) => {
  const w = await world(t);
  w.web.body = OTHER;
  const changed = await w.held();
  const old = readFileSync(new URL('../public/js/views/research.js', import.meta.url), 'utf8');
  for (const name of ['>Flag…<', "'Evidence'", "'active'"]) assert.ok(old.includes(name), name);
  const shown = placeNames(changed);
  assert.ok(shown.includes(`on Ideas, under ${IDEAS.tabs.topics}, open the story and press "${IDEAS.story.unflag}" beside the source`), shown);
  assert.match(shown, /if the story is no longer listed: in the older app, under Ideas, More tools, Evidence/);
  assert.doesNotMatch(shown, /→/);
  assert.equal(pictureModel({ id: 'p', state: 'review', lastError: changed }).why, shown, 'the page of the post says it so');
  assert.match(plainError(changed).tryThis, /Ideas, More tools, Evidence.*"Flag…"/);
  w.web.status = 404;
  await w.approve();
  const gone = await w.held();
  assert.match(placeNames(gone), /with Paste a link on Ideas/);
  assert.match(plainError(gone).tryThis, /Add URL.*new post/);
});
