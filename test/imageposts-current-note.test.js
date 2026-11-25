// A post that is live must not keep showing the error of an earlier try: the API both Posts pages read hides a note once
// a finished publish made it out of date. A note about a platform that is still missing stays, as does one that is not
// about publishing, and one written about the live post itself. Nothing stored is changed. No network.
import { freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createImagePost, getImagePost } from '../src/imageposts/store.js';
import { configIssueNote } from '../src/publishing/instagram.js';
import { registerImagePosts, summary } from '../src/web/api-imageposts.js';

const AT = '2026-11-25T04:00:40.634Z';
const IG_FAILED = 'Instagram carousel picture 2 failed: टाइमआउट: मीडिया डाउनलोड करने में बहुत अधिक समय लगता है.';
const HELD = 'Held: 0 source(s) removed, 0 changed, 1 could not be checked. Read the sources again before approving.';

const post = (over) => ({ id: 'ip_x', state: 'published', slides: [], igPostedAt: null, fbPostedAt: null, ytPostedAt: null, igState: null, fbState: null, lastError: null, ...over });
const shown = (over) => summary(post(over)).lastError;
const both = { igPostedAt: AT, fbPostedAt: AT };

test('a platform\'s own old failure is hidden once that platform has the post', () => {
  assert.equal(shown({ igPostedAt: AT, lastError: 'Instagram carousel picture 4 failed: timeout' }), null);
  assert.equal(shown({ ...both, lastError: IG_FAILED }), null);
  assert.equal(shown({ ...both, lastError: 'Not sent to Instagram: Publishing is paused' }), null);
  assert.equal(shown({ ...both, lastError: 'Facebook publishing was interrupted; inspect the remote post before resuming. Jobs will not replay it automatically.' }), null);
  assert.equal(shown({ igUrl: 'https://www.instagram.com/p/X/', lastError: IG_FAILED }), null, 'a saved link also means it is there');
});

test('an old "Held" note is hidden once the post is live with nothing missing', () => {
  assert.equal(shown({ ...both, lastError: HELD }), null);
  assert.equal(shown({ igPostedAt: AT, lastError: HELD }), null);
});

test('a note about a platform that is not posted yet stays (partly published)', () => {
  assert.equal(shown({ fbPostedAt: AT, lastError: IG_FAILED }), IG_FAILED);
  const refused = 'Not sent to Facebook: Publishing is paused';
  assert.equal(shown({ igPostedAt: AT, lastError: refused }), refused);
  assert.equal(shown({ igPostedAt: AT, fbState: { failure: { note: 'Facebook upload failed', check: false } }, lastError: HELD }), HELD);
  assert.deepEqual(summary(post({ fbPostedAt: AT, lastError: IG_FAILED })).publishNotes, { instagram: IG_FAILED });
});

test('a "Held" note on a post that is on neither Instagram nor Facebook stays', () => {
  assert.equal(shown({ state: 'review', lastError: HELD }), HELD);
  assert.equal(shown({ ytPostedAt: AT, lastError: HELD }), HELD, 'marked posted on YouTube only');
});

test('a note that is not about a finished publish stays', () => {
  for (const note of ['Render issue: slide 3 text is too long for the cover', 'Replaced by ip_other (new cover)']) assert.equal(shown({ ...both, lastError: note }), note);
});

test('what Instagram reported about the live post itself stays', () => {
  for (const code of ['CAPTION_NOT_ATTACHED', 'USER_TAGGING_FAILURE', 'SOMETHING_NEW']) {
    assert.equal(shown({ ...both, lastError: configIssueNote(code) }), configIssueNote(code), code);
  }
});

test('the list and the post page read hide the old note; the stored note is not touched', () => {
  const db = freshDb('ip-current-note');
  const settings = settingsFor(db);
  const { id } = createImagePost(db, { kind: 'work', title: 'Excel', theme: 'Excel' });
  db.run(`UPDATE image_posts SET state = 'published', ig_posted_at = ?, fb_posted_at = ?, last_error = ? WHERE id = ?`, AT, AT, IG_FAILED, id);

  const gets = new Map();
  const router = new Proxy({}, { get: (_t, method) => (route, handler) => { if (method === 'get') gets.set(route, handler); } });
  registerImagePosts(router, { db, getSettings: () => settings, secrets: { has: () => false } });
  const read = (route, params = {}) => {
    let body = null;
    gets.get(route)({}, { writeHead() {}, end: (text) => { body = JSON.parse(text); } }, params, new URL('http://127.0.0.1/api/image-posts'));
    return body.data;
  };

  assert.equal(read('/api/image-posts')[0].lastError, null);
  assert.equal(read('/api/image-posts/:id', { id }).lastError, null);
  assert.equal(getImagePost(db, id).lastError, IG_FAILED);
});
