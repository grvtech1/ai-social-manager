// App v5 W1.4 "Never lose typing" on the Post screen: the caption fields come back after a reload (restoreDrafts), the notice says so with
// a visible "Use the saved version" button, and a saved caption or a Cancel clears the kept typing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDrafts } from '../public/v5/core/drafts.js';
import { restoreDrafts, bringBack, forgetPlatform, forgetAll, heldFields } from '../public/v5/features/post/caption-drafts.js';
import { captionsOf, joinCaption } from '../public/v5/features/post/caption.model.js';
import { captionView } from '../public/v5/features/post/post.view.js';
import { STRINGS } from '../public/v5/strings/en.js';

const PKG = Object.freeze({
  platforms: Object.freeze({
    youtube: Object.freeze({ title: 'Saved title', description: 'Saved description' }),
    instagram: Object.freeze({ caption: 'Saved caption\n\n#one #two', hashtags: Object.freeze(['#one', '#two']) }),
  }),
});
const NEWER = Object.freeze({ platforms: { ...PKG.platforms, instagram: { caption: 'Edited on the laptop\n\n#one #two', hashtags: ['#one', '#two'] } } });

function setup() {
  const map = new Map();
  const storage = {
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
  const cancelled = [];
  return { map, drafts: createDrafts({ storage, now: () => 5000 }), writer: { cancel: (...a) => cancelled.push(a) }, cancelled };
}

test('nothing kept: the fields are the saved words and there is no notice', () => {
  const { drafts } = setup();
  const { typed, notice } = restoreDrafts(drafts, 'c1', PKG);
  assert.deepEqual(typed, captionsOf(PKG));
  assert.equal(notice, null);
});

test('typing kept over the same saved words comes back, with the "restored" notice', () => {
  const { drafts } = setup();
  drafts.save('c1', 'caption', 'My unsaved caption', 'Saved caption');
  drafts.save('c1', 'title', 'My unsaved title', 'Saved title');
  const { typed, notice } = restoreDrafts(drafts, 'c1', PKG);
  assert.equal(typed.instagram.caption, 'My unsaved caption');
  assert.equal(typed.instagram.hashtags, '#one #two');
  assert.equal(typed.youtube.title, 'My unsaved title');
  assert.equal(typed.youtube.description, 'Saved description');
  assert.deepEqual(notice, { kind: 'restored', held: {} });
});

test('a draft for another video is not used', () => {
  const { drafts } = setup();
  drafts.save('c2', 'caption', 'Not this video', 'Saved caption');
  assert.equal(restoreDrafts(drafts, 'c1', PKG).notice, null);
});

test('when the saved words changed since he typed, the saved words stay and the draft is held with a "changed" notice', () => {
  const { drafts } = setup();
  drafts.save('c1', 'caption', 'My unsaved caption', 'Saved caption');
  const { typed, notice } = restoreDrafts(drafts, 'c1', NEWER);
  assert.equal(typed.instagram.caption, 'Edited on the laptop', 'nothing is silently overwritten');
  assert.deepEqual(notice, { kind: 'changed', held: { instagram: { caption: 'My unsaved caption' } } });
});

test('bringBack puts the held typing into the fields and keeps it over the new saved words', () => {
  const { drafts } = setup();
  drafts.save('c1', 'caption', 'My unsaved caption', 'Saved caption');
  const { typed, notice } = restoreDrafts(drafts, 'c1', NEWER);
  const back = bringBack(drafts, 'c1', NEWER, typed, notice.held);
  assert.equal(back.instagram.caption, 'My unsaved caption');
  assert.equal(typed.instagram.caption, 'Edited on the laptop', 'the old object is untouched');
  assert.deepEqual(restoreDrafts(drafts, 'c1', NEWER).notice?.kind, 'restored', 'a reload now sees it over the current saved words');
});

test('forgetPlatform removes that platform\'s kept typing and any write still waiting; the other platform keeps its own', () => {
  const { map, drafts, writer, cancelled } = setup();
  drafts.save('c1', 'caption', 'a', 'x');
  drafts.save('c1', 'hashtags', 'b', 'x');
  drafts.save('c1', 'title', 'c', 'x');
  forgetPlatform(drafts, writer, 'c1', 'instagram');
  assert.deepEqual([...map.keys()], ['asm.v5.draft.c1.title']);
  assert.deepEqual(cancelled, [['c1', 'caption'], ['c1', 'hashtags']]);
});

test('a save does not delete typing that was held because the saved words changed', () => {
  const { map, drafts, writer, cancelled } = setup();
  drafts.save('c1', 'caption', 'My unsaved caption', 'Saved caption'); // held: the saved caption changed since (NEWER)
  drafts.save('c1', 'hashtags', '#one #two #three', '#one #two');
  const { typed, notice } = restoreDrafts(drafts, 'c1', NEWER);
  assert.equal(notice.kind, 'changed');
  const typedNow = { ...typed, instagram: { ...typed.instagram, hashtags: '#one #two #three' } }; // he changed only the hashtags and saves
  const keep = heldFields(notice, 'instagram', typedNow, captionsOf(NEWER));
  assert.deepEqual(keep, ['caption']);
  forgetPlatform(drafts, writer, 'c1', 'instagram', keep);
  assert.deepEqual([...map.keys()], ['asm.v5.draft.c1.caption'], 'the held caption stays; the saved hashtags are cleared');
  assert.deepEqual(cancelled, [['c1', 'hashtags']]);
});

test('typing into a held field replaces the held draft, so a save of it clears it', () => {
  const { drafts } = setup();
  drafts.save('c1', 'caption', 'My unsaved caption', 'Saved caption');
  const { typed, notice } = restoreDrafts(drafts, 'c1', NEWER);
  const typedNow = { ...typed, instagram: { ...typed.instagram, caption: 'Typed again after the notice' } };
  assert.deepEqual(heldFields(notice, 'instagram', typedNow, captionsOf(NEWER)), []);
  assert.deepEqual(heldFields(null, 'instagram', typed, captionsOf(NEWER)), []);
});

test('forgetAll removes the kept typing of both platforms', () => {
  const { map, drafts, writer } = setup();
  drafts.save('c1', 'caption', 'a', 'x');
  drafts.save('c1', 'description', 'd', 'x');
  forgetAll(drafts, writer, 'c1');
  assert.equal(map.size, 0);
});

test('the notice shows "Restored your unsaved typing" and a visible "Use the saved version" button', () => {
  const html = String(captionView({ fields: captionsOf(PKG), notice: { kind: 'restored', held: {} } }));
  assert.match(html, /Restored your unsaved typing/);
  assert.match(html, /<button type="button" class="btn sm" data-draft="discard">Use the saved version<\/button>/);
  assert.doesNotMatch(html, /data-draft="keep"/);
  assert.doesNotMatch(html, /style=/);
});

test('the "changed" notice offers both: bring back my typing, or use the saved version', () => {
  const html = String(captionView({ fields: captionsOf(PKG), notice: { kind: 'changed', held: { instagram: { caption: 'x' } } } }));
  assert.match(html, /data-draft="keep">Bring back my typing</);
  assert.match(html, /data-draft="discard">Use the saved version</);
  assert.match(html, /saved version changed/i);
});

test('no notice: the caption panel is drawn as before', () => {
  const html = String(captionView({ fields: captionsOf(PKG) }));
  assert.doesNotMatch(html, /data-draft/);
});

test('the notice words are plain English (no emoji, no path, no jargon)', () => {
  for (const text of Object.values(STRINGS.draft)) {
    assert.match(text, /^[\x20-\x7E]+$/, text);
    assert.doesNotMatch(text, /localStorage|draft|json|token|\//i, text);
  }
});

// Drafts kept before the Hashtags box existed hold the WHOLE caption in the caption box, typed over the whole saved caption.
const WHOLE = 'Saved caption\n\n#one #two';
const posted = (typed) => joinCaption(typed.instagram.caption, typed.instagram.hashtags);

test('an old whole-caption draft comes back split: the tags stand in the Hashtags box and go out once', () => {
  const { drafts } = setup();
  drafts.save('c1', 'caption', 'New words\n\n#one #two', WHOLE);
  const { typed, notice } = restoreDrafts(drafts, 'c1', PKG);
  assert.equal(typed.instagram.caption, 'New words');
  assert.equal(typed.instagram.hashtags, '#one #two');
  assert.equal(posted(typed), 'New words\n\n#one #two');
  assert.equal(notice.kind, 'restored', 'the saved words are the ones he typed over');
  assert.equal(posted(restoreDrafts(drafts, 'c1', PKG).typed), 'New words\n\n#one #two', 'and after one more reload');
});

test('an old draft where he changed or took out the tags keeps his tags', () => {
  const changed = setup();
  changed.drafts.save('c1', 'caption', 'Saved caption\n\n#three', WHOLE);
  assert.equal(posted(restoreDrafts(changed.drafts, 'c1', PKG).typed), 'Saved caption\n\n#three');
  const gone = setup();
  gone.drafts.save('c1', 'caption', 'New words', WHOLE);
  assert.equal(posted(restoreDrafts(gone.drafts, 'c1', PKG).typed), 'New words');
  const both = setup();
  both.drafts.save('c1', 'caption', 'New words\n\n#one', WHOLE);
  both.drafts.save('c1', 'hashtags', '#one #two #four', '#one #two');
  assert.equal(restoreDrafts(both.drafts, 'c1', PKG).typed.instagram.hashtags, '#one #two #four');
});

test('an old draft over words that changed since is held split, and "Bring back my typing" gives each tag once', () => {
  const { drafts } = setup();
  drafts.save('c1', 'caption', 'New words\n\n#one #two', WHOLE);
  const { typed, notice } = restoreDrafts(drafts, 'c1', NEWER);
  assert.equal(notice.kind, 'changed');
  assert.equal(typed.instagram.caption, 'Edited on the laptop');
  const back = bringBack(drafts, 'c1', NEWER, typed, notice.held);
  assert.equal(posted(back), 'New words\n\n#one #two');
  assert.equal(posted(restoreDrafts(drafts, 'c1', NEWER).typed), 'New words\n\n#one #two');
});

test('a tag line he typed into the caption box moves to the Hashtags box without losing the tags that were there', () => {
  const { drafts } = setup();
  drafts.save('c1', 'caption', 'My words\n\n#three #one', 'Saved caption');
  const { typed } = restoreDrafts(drafts, 'c1', PKG);
  assert.deepEqual(typed.instagram, { caption: 'My words', hashtags: '#one #two #three' });
});
