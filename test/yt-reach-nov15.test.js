// 15 Nov reach audit: (1) Hinglish videos were uploaded with defaultAudioLanguage 'en' (only 'hi' mapped to Hindi),
// so YouTube first tested Hindi-speech Shorts on English viewers; (2) the same video went up twice (GPT-6-Cyber
// 10 Nov x2, "Step by step" 13 + 14 Nov, PHP2Shell, AI police) and the repeats got 0-2 views.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { newId } from '../src/core/util.js';
import { youtubeLanguage, youtubeResource } from '../src/publishing/youtube.js';
import { youtubeDuplicate } from '../src/publishing/youtube-duplicate.js';

const settings = { publishing: { youtube: { categoryId: '27', privacyStatus: 'public', selfDeclaredMadeForKids: false } } };
const pkgOf = (language) => ({ language, platforms: { youtube: { title: 't', description: 'd', tags: [] } } });

test('Hinglish and Hindi videos tell YouTube the audio is Hindi; English stays English', () => {
  assert.equal(youtubeLanguage('hinglish'), 'hi');
  assert.equal(youtubeLanguage('hi'), 'hi');
  assert.equal(youtubeLanguage('en'), 'en');
  assert.equal(youtubeLanguage(undefined), 'en');
  const r = youtubeResource(pkgOf('hinglish'), settings);
  assert.equal(r.snippet.defaultAudioLanguage, 'hi');
  assert.equal(r.snippet.defaultLanguage, 'hi');
  assert.equal(youtubeResource(pkgOf('en'), settings).snippet.defaultAudioLanguage, 'en');
});

const DAY = 86_400_000;
function seed(db, { title, sha = null, platform = 'youtube', state = 'published', ageDays = 1, url = 'https://www.youtube.com/shorts/old1' }) {
  const contentId = newId('cnt');
  const versionId = newId('ver');
  const postId = newId('post');
  const at = new Date(Date.now() - ageDays * DAY).toISOString();
  db.run("INSERT INTO content_items (id, title, state, created_at, updated_at) VALUES (?, ?, 'published', ?, ?)", contentId, title, at, at);
  db.run('INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, ?, ?, ?, ?)',
    versionId, contentId, JSON.stringify({ platforms: { youtube: { title } } }), newId('h'), 'test', at);
  if (sha) db.run("INSERT INTO renders (id, content_id, version_id, status, video_sha256, created_at) VALUES (?, ?, ?, 'succeeded', ?, ?)", newId('rnd'), contentId, versionId, sha, at);
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_url, published_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'apr_x', ?, 'api', ?, ?, ?, ?)",
    postId, contentId, platform, versionId, state, url, state === 'published' ? at : null, at, at);
  return postId;
}

test('a YouTube upload with the same title (case and spaces ignored) as one published in the last 30 days is a duplicate', () => {
  const db = freshDb();
  seed(db, { title: '"Step by step" likhna band karo? | Reasoning models' });
  const me = seed(db, { title: 'x', state: 'publishing', url: null });
  const dup = youtubeDuplicate(db, { postId: me, title: '  "step by STEP" likhna band karo? |  reasoning models ', sha256: null });
  assert.equal(dup?.url, 'https://www.youtube.com/shorts/old1');
});

test('the same video file under a new title is a duplicate too', () => {
  const db = freshDb();
  seed(db, { title: 'GPT-6-Cyber: OpenAI ka itna powerful AI', sha: 'a'.repeat(64) });
  const me = seed(db, { title: 'x', state: 'publishing', url: null });
  assert.ok(youtubeDuplicate(db, { postId: me, title: 'A brand new title', sha256: 'a'.repeat(64) }));
});

test('not a duplicate: another title and file, an upload older than 30 days, another platform, an unpublished post, or itself', () => {
  const db = freshDb();
  seed(db, { title: 'Old one', ageDays: 31 });
  seed(db, { title: 'Insta only', platform: 'instagram' });
  seed(db, { title: 'Failed upload', state: 'failed' });
  const me = seed(db, { title: 'Mine', state: 'published' });
  for (const title of ['Something else', 'Old one', 'Insta only', 'Failed upload', 'Mine']) {
    assert.equal(youtubeDuplicate(db, { postId: me, title, sha256: 'b'.repeat(64) }), null, title);
  }
});

test('publishYoutube checks for a duplicate before any upload starts', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../src/publishing/publisher.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('async function publishYoutube'));
  assert.ok(body.indexOf('youtubeDuplicate(') > 0 && body.indexOf('youtubeDuplicate(') < body.indexOf('youtubeUpload('));
});
