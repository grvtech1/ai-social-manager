// App v5 P1A (PR 2): captions per platform on the Post screen. Saving a caption is PUT /api/content/:id/package, which makes a new
// version (src/content/store.js addVersion), and a new version takes the owner's approval away (approvals revoked, approved_version_id
// cleared). So before saving an edit of an approved video the screen shows "Changing the caption needs a new OK".
import test from 'node:test';
import assert from 'node:assert/strict';
import { captionsOf, withCaption, captionChanged, changeStep, orphanTags, joinCaption } from '../public/v5/features/post/caption.model.js';
import { captionView } from '../public/v5/features/post/post.view.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { validatePackage } from '../src/content/package-schema.js';
import { getIdea } from '../src/research/ideas.js';
import { defaultSettings } from '../src/core/settings.js';

const PKG = Object.freeze({
  topic: { title: 'Gemini' },
  platforms: Object.freeze({
    youtube: Object.freeze({ title: 'Gemini ab aapka kaam khud karega', description: 'Kaise? Dekho.', tags: ['AI'], containsSyntheticMedia: false }),
    instagram: Object.freeze({ caption: 'Gemini ka naya Tasks: kaam likho, wo karega.\n\n#gemini #aitools', hashtags: Object.freeze(['#gemini', '#aitools']), isAiGenerated: true }),
  }),
});

test('captionsOf reads the fields he can edit; Facebook has none (it uses the Instagram caption)', () => {
  assert.deepEqual(captionsOf(PKG), {
    instagram: { caption: 'Gemini ka naya Tasks: kaam likho, wo karega.', hashtags: '#gemini #aitools' },
    youtube: { title: 'Gemini ab aapka kaam khud karega', description: 'Kaise? Dekho.' },
  });
  assert.deepEqual(captionsOf(null), { instagram: { caption: '', hashtags: '' }, youtube: { title: '', description: '' } });
});

test('withCaption returns a new package with only that platform changed; the old one is untouched', () => {
  const { pkg, error } = withCaption(PKG, 'instagram', { caption: '  Naya caption, Hinglish mein.  ', hashtags: '#gemini, #hinglish' });
  assert.equal(error, '');
  assert.equal(pkg.platforms.instagram.caption, 'Naya caption, Hinglish mein.\n\n#gemini #hinglish');
  assert.deepEqual(pkg.platforms.instagram.hashtags, ['#gemini', '#hinglish']);
  assert.equal(pkg.platforms.instagram.isAiGenerated, true, 'other Instagram fields kept');
  assert.equal(pkg.platforms.youtube, PKG.platforms.youtube, 'YouTube untouched');
  assert.equal(pkg.topic, PKG.topic);
  assert.equal(PKG.platforms.instagram.caption, 'Gemini ka naya Tasks: kaam likho, wo karega.\n\n#gemini #aitools', 'not mutated');
  const yt = withCaption(PKG, 'youtube', { title: 'Naya title', description: '' });
  assert.equal(yt.error, '');
  assert.equal(yt.pkg.platforms.youtube.title, 'Naya title');
  assert.deepEqual(yt.pkg.platforms.youtube.tags, ['AI']);
});

test('withCaption refuses what the server would refuse, in simple English', () => {
  assert.equal(withCaption(PKG, 'instagram', { caption: '   ', hashtags: '' }).error, 'Write a caption.');
  assert.equal(withCaption(PKG, 'instagram', { caption: 'a'.repeat(2201), hashtags: '' }).error, 'The Instagram caption can be 2200 letters at most.');
  assert.equal(withCaption(PKG, 'instagram', { caption: 'ok', hashtags: '#ok gemini' }).error, 'A hashtag starts with # and has only letters, numbers or _: gemini');
  assert.equal(withCaption(PKG, 'instagram', { caption: 'ok', hashtags: Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' ') }).error, 'Use 30 hashtags at most.');
  assert.equal(withCaption(PKG, 'youtube', { title: '', description: '' }).error, 'Write a title.');
  assert.equal(withCaption(PKG, 'youtube', { title: 'x'.repeat(101), description: '' }).error, 'The YouTube title can be 100 letters at most.');
  assert.equal(withCaption(PKG, 'youtube', { title: 'ok', description: 'd'.repeat(4901) }).error, 'The YouTube description can be 4900 letters at most.');
  assert.equal(withCaption(PKG, 'instagram', { caption: '', hashtags: '' }).pkg, null, 'no package when refused');
});

test('captionChanged: Save is only needed when the words differ from the saved ones', () => {
  assert.equal(captionChanged(PKG, 'instagram', { caption: 'Gemini ka naya Tasks: kaam likho, wo karega.', hashtags: '#gemini #aitools' }), false);
  assert.equal(captionChanged(PKG, 'instagram', { caption: 'Gemini ka naya Tasks: kaam likho, wo karega. ', hashtags: '#gemini  #aitools' }), false, 'spaces alone are no change');
  assert.equal(captionChanged(PKG, 'instagram', { caption: 'New', hashtags: '#gemini #aitools' }), true);
  assert.equal(captionChanged(PKG, 'youtube', { title: 'Gemini ab aapka kaam khud karega', description: 'Changed' }), true);
});

test('changeStep: an approved video warns first; a confirmed change or an unapproved video saves', () => {
  assert.equal(changeStep({ approved: true, confirmed: false }), 'warn');
  assert.equal(changeStep({ approved: true, confirmed: true }), 'save');
  assert.equal(changeStep({ approved: false, confirmed: false }), 'save');
});

test('the caption panel: the tabs, the fields, and Save; the warning shows before the save', () => {
  const fields = captionsOf(PKG);
  const idle = String(captionView({ tab: 'instagram', fields, step: 'edit', dirty: true, lang: 'hi-Latn' }));
  assert.match(idle, /role="tablist"/);
  assert.match(idle, /aria-selected="true"[^>]*>Instagram</);
  assert.match(idle, /<textarea[^>]*id="cap-text"[^>]*>Gemini ka naya Tasks/);
  assert.match(idle, /lang="hi-Latn"/, 'his caption is marked as Hinglish text, the labels stay English');
  assert.match(idle, /<button[^>]*data-cap="save"[^>]*>Save caption</);
  assert.doesNotMatch(idle, /needs a new OK/);
  const warn = String(captionView({ tab: 'instagram', fields, step: 'warn', dirty: true }));
  assert.match(warn, /role="alert"/);
  assert.match(warn, /Changing the caption needs a new OK/);
  assert.match(warn, /Saving a new caption makes a new version: the video is made again and needs your OK again\./, 'it says both: a re-render and a new OK');
  assert.match(warn, /data-cap="confirm"[^>]*>Save and approve again later</);
  assert.match(warn, /data-cap="cancel"[^>]*>Keep the old caption</);
  assert.doesNotMatch(warn, /style=|onclick/i);
});

test('the caption panel: Cancel (back to the saved words) is on only while some caption is changed and not saving', () => {
  const fields = captionsOf(PKG);
  const cancel = (html) => html.match(/<div class="ft">.*?<button[^>]*data-cap="cancel"[^>]*>Cancel<\/button>/s)?.[0] ?? '';
  const changed = String(captionView({ tab: 'instagram', fields, step: 'edit', dirty: true, changed: true }));
  assert.ok(cancel(changed), 'a Cancel button sits by Save');
  assert.doesNotMatch(cancel(changed).match(/<button[^>]*data-cap="cancel"[^>]*>/)[0], /disabled/);
  const same = String(captionView({ tab: 'instagram', fields, step: 'edit', dirty: false, changed: false }));
  assert.match(cancel(same).match(/<button[^>]*data-cap="cancel"[^>]*>/)?.[0] ?? '', /disabled/, 'nothing to cancel: off');
  const busy = String(captionView({ tab: 'instagram', fields, step: 'edit', dirty: true, changed: true, busy: true }));
  assert.match(cancel(busy).match(/<button[^>]*data-cap="cancel"[^>]*>/)?.[0] ?? '', /disabled/, 'while saving: off');
  const fb = String(captionView({ tab: 'facebook', fields, step: 'edit', changed: true }));
  assert.ok(cancel(fb), 'the Facebook tab offers Cancel too (an Instagram edit is waiting)');
});

test('the caption panel: while saving, the fields are read-only (typed words would be lost on the reload); after, they are editable', () => {
  const fields = captionsOf(PKG);
  const ig = String(captionView({ tab: 'instagram', fields, step: 'edit', dirty: true, changed: true, busy: true }));
  assert.match(ig, /<textarea[^>]*id="cap-text"[^>]*readonly/);
  assert.match(ig, /<input[^>]*id="cap-tags"[^>]*readonly/);
  const yt = String(captionView({ tab: 'youtube', fields, step: 'edit', busy: true }));
  assert.match(yt, /<input[^>]*id="cap-title"[^>]*readonly/);
  assert.match(yt, /<textarea[^>]*id="cap-desc"[^>]*readonly/);
  for (const tab of ['instagram', 'youtube']) assert.doesNotMatch(String(captionView({ tab, fields, step: 'edit' })), /readonly/);
});

test('the caption panel: YouTube shows title and description; Facebook says it uses the Instagram caption; an error is shown', () => {
  const fields = captionsOf(PKG);
  const yt = String(captionView({ tab: 'youtube', fields, step: 'edit' }));
  assert.match(yt, /id="cap-title"[^>]*value="Gemini ab aapka kaam khud karega"/);
  assert.match(yt, /32 of 100/);
  const fb = String(captionView({ tab: 'facebook', fields, step: 'edit' }));
  assert.match(fb, /Facebook uses the Instagram caption\./);
  assert.doesNotMatch(fb, /data-cap="save"/);
  const bad = String(captionView({ tab: 'instagram', fields, step: 'edit', error: 'Write a caption.' }));
  assert.match(bad, /class="say bad"[^>]*>Write a caption\.</);
  const escaped = String(captionView({ tab: 'instagram', fields: { ...fields, instagram: { caption: '<img src=x onerror=alert(1)>', hashtags: '' } }, step: 'edit' }));
  assert.doesNotMatch(escaped, /<img src=x/);
});

// Instagram and Facebook get platforms.instagram.caption only: the hashtags box is that caption's last line of hashtags, so what he
// sees is what is posted. PKG above stores tags that are not in its caption.
const igOf = (caption, hashtags = []) => ({ ...PKG, platforms: { ...PKG.platforms, instagram: { ...PKG.platforms.instagram, caption, hashtags } } });
const saveIg = (pkg, fields) => withCaption(pkg, 'instagram', fields);

test('the last line made only of hashtags is the Hashtags box; hashtags inside the text stay in the text', () => {
  assert.deepEqual(captionsOf(igOf('Body #inside the line.\n\n#a #b', ['#old'])).instagram, { caption: 'Body #inside the line.', hashtags: '#a #b' });
  assert.deepEqual(captionsOf(igOf('Body.\n#a, #b\n\n')).instagram, { caption: 'Body.', hashtags: '#a #b' });
  assert.deepEqual(captionsOf(igOf('Follow for more #ai', ['#ai'])).instagram, { caption: 'Follow for more #ai', hashtags: '' });
});

test('a save writes the text, a blank line and the tags into the caption, and the same list into hashtags', () => {
  const pkg = igOf('Body.\n\n#a #b', ['#a', '#b']);
  const next = saveIg(pkg, { caption: 'New body. ', hashtags: '#a #c' }).pkg.platforms.instagram;
  assert.equal(next.caption, 'New body.\n\n#a #c');
  assert.deepEqual(next.hashtags, ['#a', '#c']);
  assert.equal(saveIg(pkg, { caption: 'New body.', hashtags: '' }).pkg.platforms.instagram.caption, 'New body.');
  assert.equal(captionChanged(pkg, 'instagram', captionsOf(pkg).instagram), false, 'reading and saving unchanged is no change');
});

test('the limits count the joined text: 2,200 characters and 30 hashtags, the ones inside the text too', () => {
  // text + one line break + the 9 letters of the tag: the blank line is given up before the words are refused
  assert.equal(saveIg(PKG, { caption: 'a'.repeat(2191), hashtags: '#abcdefgh' }).error, 'The Instagram caption can be 2200 letters at most.');
  assert.equal(saveIg(PKG, { caption: 'a'.repeat(2190), hashtags: '#abcdefgh' }).pkg.platforms.instagram.caption, `${'a'.repeat(2190)}\n#abcdefgh`);
  assert.equal(saveIg(PKG, { caption: 'a'.repeat(2189), hashtags: '#abcdefgh' }).pkg.platforms.instagram.caption, `${'a'.repeat(2189)}\n\n#abcdefgh`);
  const inside = Array.from({ length: 20 }, (_, i) => `#in${i}`).join(' ');
  assert.equal(saveIg(PKG, { caption: `Text ${inside} more`, hashtags: Array.from({ length: 11 }, (_, i) => `#t${i}`).join(' ') }).error, 'Use 30 hashtags at most.');
});

const BARE = igOf('Gemini ka naya Tasks: kaam likho, wo karega.', ['#gemini', '#aitools']); // the old screen saved tags beside the caption

test('stored tags that are not in the caption get one quiet line with a button; in the box they are not said again', () => {
  const shown = (pkg, fields = captionsOf(pkg)) => String(captionView({ tab: 'instagram', fields, orphans: orphanTags(pkg, fields.instagram) }));
  assert.deepEqual(orphanTags(BARE, captionsOf(BARE).instagram), ['#gemini', '#aitools']);
  assert.match(shown(BARE), /#gemini #aitools were saved here before but are not in the caption, so they are not posted\./);
  assert.match(shown(BARE), /data-cap="add-tags"[^>]*>Add them</);
  assert.match(shown(igOf('About #gemini.', ['#Gemini', '#aitools'])), /#aitools was saved here before but is not in the caption, so it is not posted\..*>Add it</);
  assert.deepEqual(orphanTags(BARE, { caption: 'x', hashtags: '#gemini #aitools' }), []);
  const taken = igOf('Body.\n\n#a', ['#a']);
  assert.deepEqual(orphanTags(taken, { caption: 'Body.', hashtags: '' }), [], 'a tag he takes out of the box now is not "saved here before"');
  assert.doesNotMatch(shown(taken), /saved here before/);
});

test('a saved 2,200-character caption with one newline before the tags counts 2,200 and can be saved', () => {
  const caption = `${'a'.repeat(2196)}\n#ai`;
  assert.equal(caption.length, 2200);
  const pkg = { ...PKG, platforms: { ...PKG.platforms, instagram: { ...PKG.platforms.instagram, caption, hashtags: ['#ai'] } } };
  const fields = captionsOf(pkg).instagram;
  assert.equal(joinCaption(fields.caption, fields.hashtags), caption);
  const out = withCaption(pkg, 'instagram', fields);
  assert.equal(out.error, '');
  assert.equal(out.pkg.platforms.instagram.caption, caption);
  const edited = withCaption(pkg, 'instagram', { ...fields, caption: `b${fields.caption.slice(1)}` });
  assert.equal(edited.error, '', 'a small edit of the same length saves too');
});

test('Hindi hashtags are hashtags: they go to the Hashtags box, are accepted there and pass the package check', () => {
  const real = packageFromIdea(getIdea('agents-explained'), defaultSettings());
  const pkg = { ...real, platforms: { ...real.platforms, instagram: { ...real.platforms.instagram, caption: 'Text\n\n#हिंदी #ai', hashtags: ['#ai'] } } };
  assert.deepEqual(captionsOf(pkg).instagram, { caption: 'Text', hashtags: '#हिंदी #ai' });
  const out = withCaption(pkg, 'instagram', { caption: 'Text', hashtags: '#हिंदी #ज़रूरी #ai' });
  assert.equal(out.error, '');
  assert.equal(validatePackage(out.pkg).ok, true);
  assert.notEqual(withCaption(pkg, 'instagram', { caption: 'Text', hashtags: '#a-b' }).error, '');
});
