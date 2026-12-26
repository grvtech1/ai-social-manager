// Post, "Before it goes out": the pure model. Every sentence comes from the package's real values, a change makes a new package without
// touching the old one, and the result passes the app's own package check. Synthetic data only, no database, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { packageFromIdea } from '../src/scripting/template.js';
import { validatePackage } from '../src/content/package-schema.js';
import { getIdea } from '../src/research/ideas.js';
import { defaultSettings } from '../src/core/settings.js';
import {
  aiFacts, addTags, askLines, buildPackage, changes, holdFor, lockOf, conflicts, drafted, keepMine, sendsNow, paidMissing, partNote, tagDraft, useSaved, platformsOf, savedDetails, spokenEnd, summary, tagSize, values,
} from '../public/v5/features/post/details.model.js';

const SETTINGS = defaultSettings();
const REAL = () => packageFromIdea(getIdea('agents-explained'), SETTINGS);
const BOTH = Object.freeze({ youtube: true, meta: ['instagram', 'facebook'] });
const freeze = (o) => { Object.values(o ?? {}).forEach((v) => { if (v && typeof v === 'object') freeze(v); }); return Object.freeze(o); };
const withAi = (pkg, patch) => ({ ...pkg, disclosures: { ...pkg.disclosures, ...patch } });
const tagged = (n, extra = {}) => {
  const pkg = REAL();
  return { ...pkg, ...extra, platforms: { ...pkg.platforms, youtube: { ...pkg.platforms.youtube, tags: Array.from({ length: n }, (_, i) => `tag ${i}`), containsSyntheticMedia: false } } };
};

test('the closed sentence says what each platform is told, in one line each', () => {
  const pkg = withAi(tagged(8), { syntheticVoice: true, syntheticPresenter: false, syntheticVideo: false, aiGeneratedVisuals: false, sponsorship: null });
  const on = { ...pkg, platforms: { ...pkg.platforms, instagram: { ...pkg.platforms.instagram, isAiGenerated: true } } };
  assert.deepEqual(summary(on, BOTH), {
    lines: ['YouTube: 8 tags, not marked as altered.', 'Instagram and Facebook: marked as AI made.', 'No paid partnership.'],
    warnings: [],
  });
});

test('the words follow the values: one tag, no tags, altered, a partner, only the platforms this video goes to', () => {
  const pkg = tagged(1);
  const yes = { ...pkg, platforms: { ...pkg.platforms, youtube: { ...pkg.platforms.youtube, containsSyntheticMedia: true }, instagram: { ...pkg.platforms.instagram, isAiGenerated: false } } };
  assert.equal(summary(yes, BOTH).lines[0], 'YouTube: 1 tag, marked as altered.');
  assert.equal(summary(tagged(0), BOTH).lines[0], 'YouTube: no tags, not marked as altered.');
  assert.deepEqual(summary(yes, { youtube: false, meta: ['instagram'] }).lines, ['Instagram: not marked as AI made.', 'No paid partnership.']);
  assert.deepEqual(summary(yes, { youtube: true, meta: [] }).lines, ['YouTube: 1 tag, marked as altered.', 'No paid partnership.']);
  assert.equal(summary(withAi(yes, { sponsorship: 'Acme' }), BOTH).lines.at(-1), 'Paid partnership with Acme: switch on the paid label yourself.');
});

test('an AI voice that Instagram is not told about is said out loud', () => {
  const pkg = withAi(tagged(2), { syntheticVoice: true, sponsorship: null });
  const off = { ...pkg, platforms: { ...pkg.platforms, instagram: { ...pkg.platforms.instagram, isAiGenerated: false } } };
  assert.deepEqual(summary(off, BOTH).warnings, ['This video has an AI voice, but Instagram and Facebook are not told.']);
  assert.deepEqual(summary(off, { youtube: true, meta: [] }).warnings, []);
});

test('an AI presenter or AI clips force both labels: the check before the OK fails while one is off', () => {
  const forced = withAi(tagged(2), { syntheticPresenter: true, syntheticVoice: false });
  assert.deepEqual(aiFacts(forced), { parts: ['presenter'], forced: true });
  assert.match(summary(forced, BOTH).warnings[0], /^This video has an AI presenter, so both labels must be on\./);
  const clips = { ...tagged(2), scenes: REAL().scenes.map((s, i) => (i === 1 ? { ...s, broll: { kind: 'ai', assetId: 'a1' } } : s)) };
  assert.deepEqual(aiFacts(clips), { parts: ['voice', 'clips'], forced: true });
  assert.equal(aiFacts(withAi(tagged(2), { syntheticVoice: true })).forced, false);
  assert.deepEqual(aiFacts(withAi(tagged(2), { aiTwin: true, syntheticPresenter: true, syntheticVoice: true })).parts, ['twin']);
});

test('an old package with missing fields still reads, with nothing invented', () => {
  const old = { platforms: { instagram: { caption: 'x' }, youtube: { title: 't' } } };
  assert.deepEqual(savedDetails(old), { yt: false, meta: false, tags: [], partner: '', cover: '', ctaText: '', ctaKind: '' });
  assert.deepEqual(summary(old, BOTH), { lines: ['YouTube: no tags, not marked as altered.', 'Instagram and Facebook: not marked as AI made.', 'No paid partnership.'], warnings: [] });
  assert.deepEqual(aiFacts(old), { parts: [], forced: false });
  assert.equal(spokenEnd(old), '');
  assert.deepEqual(changes(old, {}), []);
});

test('platforms: the ones this video goes to and Settings has on; Facebook comes with Instagram', () => {
  assert.deepEqual(platformsOf({ targets: ['youtube', 'instagram'], enabled: ['youtube', 'instagram', 'facebook'] }), { youtube: true, meta: ['instagram', 'facebook'] });
  assert.deepEqual(platformsOf({ targets: ['instagram'], enabled: ['youtube', 'instagram'] }), { youtube: false, meta: ['instagram'] });
  assert.deepEqual(platformsOf({ targets: [], enabled: [] }), { youtube: true, meta: ['instagram', 'facebook'] }, 'nothing known: show all');
});

test('tags: Enter or comma adds, a pasted list works, spaces are tidied', () => {
  assert.deepEqual(addTags([], '  ai   tools '), { tags: ['ai tools'], added: ['ai tools'], problem: '', left: '' });
  assert.deepEqual(addTags(['a'], 'b, c,\nd').tags, ['a', 'b', 'c', 'd']);
  assert.deepEqual(addTags(['a'], ' , '), { tags: ['a'], added: [], problem: '', left: '' });
});

test('tags: a double is refused with words and the rest still goes in', () => {
  const got = addTags(['AI Tools'], 'ai tools, gemini');
  assert.deepEqual(got.tags, ['AI Tools', 'gemini']);
  assert.equal(got.problem, '"ai tools" is already there.');
  assert.equal(got.left, '');
});

test('tags: the limits are said before they are hit, and what did not fit stays in the box', () => {
  const full = Array.from({ length: 15 }, (_, i) => `t${i}`);
  assert.deepEqual(addTags(full, 'one more'), { tags: full, added: [], problem: 'YouTube takes 15 tags here. Take one off first.', left: 'one more' });
  assert.equal(addTags([], 'x'.repeat(61)).problem, 'A tag can be 60 letters at most.');
  assert.equal(addTags([], 'a<b').problem, 'A tag cannot have < or >.');
  const long = Array.from({ length: 8 }, (_, i) => `${i}`.padEnd(60, 'z'));
  assert.equal(tagSize(long), 487);
  assert.equal(addTags(long, 'thirteen letters').problem, 'All tags together can be 500 letters at most. Take one off or use a shorter one.');
  assert.equal(tagSize(['ai tools']), 10, 'YouTube counts the quotes of a tag with a space');
});

test('a draft changes only what he touched, and the app accepts the result', () => {
  const pkg = freeze(REAL());
  const draft = { yt: true, meta: false, tags: tagDraft(savedDetails(pkg).tags, ['one', 'two']), cover: 'New words', ctaText: 'Tell me in a comment', ctaKind: 'comment' };
  assert.deepEqual(changes(pkg, draft), ['yt', 'meta', 'tags', 'cover', 'cta']);
  const { pkg: next, error } = buildPackage(pkg, draft);
  assert.equal(error, '');
  assert.equal(next.platforms.youtube.containsSyntheticMedia, true);
  assert.equal(next.platforms.instagram.isAiGenerated, false);
  assert.deepEqual(next.platforms.youtube.tags, ['one', 'two']);
  assert.equal(next.cover.text, 'New words');
  assert.deepEqual(next.cta, { text: 'Tell me in a comment', action: 'comment' });
  assert.equal(next.platforms.instagram.caption, pkg.platforms.instagram.caption);
  assert.equal(next.platforms.youtube.description, pkg.platforms.youtube.description);
  assert.deepEqual(next.disclosures, pkg.disclosures);
  const checked = validatePackage(next);
  assert.equal(checked.ok, true, JSON.stringify(checked.issues));
});

test('a draft equal to what is saved is no change, and nothing is built', () => {
  const pkg = REAL();
  const s = savedDetails(pkg);
  const same = { yt: s.yt, meta: s.meta, tags: { added: [], removed: [] }, paid: false, partner: '', cover: ` ${s.cover} `, ctaText: s.ctaText, ctaKind: s.ctaKind };
  assert.deepEqual(changes(pkg, same), []);
  assert.deepEqual(buildPackage(pkg, same), { pkg: null, error: '' });
});

test('a paid partnership writes the line the viewer sees into the description and the caption, before the hashtags', () => {
  const pkg = freeze(REAL());
  const { pkg: next, error } = buildPackage(pkg, { paid: true, partner: '  Acme ' });
  assert.equal(error, '');
  assert.equal(next.disclosures.sponsorship, 'Acme');
  const caption = next.platforms.instagram.caption;
  const tags = pkg.platforms.instagram.hashtags.join(' ');
  assert.ok(caption.endsWith(`\n\nPaid partnership: Acme\n\n${tags}`), caption);
  assert.match(next.platforms.youtube.description, /\n\nPaid partnership: Acme$/);
  assert.equal(validatePackage(next).ok, true);
  assert.equal(paidMissing(next), false);
  // Turning it off takes the same lines out again, and nothing else.
  const back = buildPackage(next, { paid: false }).pkg;
  assert.equal(back.disclosures.sponsorship, null);
  assert.equal(back.platforms.instagram.caption, pkg.platforms.instagram.caption);
  assert.equal(back.platforms.youtube.description, pkg.platforms.youtube.description);
  // A new name replaces the line where it stood.
  const renamed = buildPackage(next, { partner: 'Bolt' }).pkg;
  assert.equal(renamed.platforms.instagram.caption, caption.replace('Acme', 'Bolt'));
});

test('paid without a name, a bad name or a full caption is refused with words', () => {
  const pkg = REAL();
  assert.equal(buildPackage(pkg, { paid: true, partner: ' ' }).error, 'Write the partner name, or turn paid partnership off.');
  assert.equal(buildPackage(pkg, { paid: true, partner: 'A<b>' }).error, 'The partner name cannot have < or >.');
  const full = { ...pkg, platforms: { ...pkg.platforms, instagram: { ...pkg.platforms.instagram, caption: 'x'.repeat(2195) } } };
  assert.equal(buildPackage(full, { paid: true, partner: 'Acme' }).error, 'The caption has no room for the paid line. Make it shorter first.');
});

test('a partner saved without the line (the old editor did that) can have the line written', () => {
  const pkg = withAi(REAL(), { sponsorship: 'Acme' });
  assert.equal(paidMissing(pkg), true);
  assert.deepEqual(summary(pkg, BOTH).warnings.at(-1), 'The caption does not say it is a paid partnership yet.');
  assert.deepEqual(changes(pkg, { writeLine: true }), ['partner']);
  const next = buildPackage(pkg, { writeLine: true }).pkg;
  assert.match(next.platforms.instagram.caption, /Paid partnership: Acme/);
});

test('cover and last-line words may not be emptied', () => {
  assert.equal(buildPackage(REAL(), { cover: ' ' }).error, 'Write the words for the cover.');
  assert.equal(buildPackage(REAL(), { ctaText: '' }).error, 'Write what you ask for.');
});

test('the values on screen are the draft over the saved ones; a forced label that is on cannot be turned off', () => {
  const forced = withAi(tagged(1), { syntheticPresenter: true });
  const on = { ...forced, platforms: { ...forced.platforms, youtube: { ...forced.platforms.youtube, containsSyntheticMedia: true }, instagram: { ...forced.platforms.instagram, isAiGenerated: true } } };
  assert.equal(values(on, { yt: false, meta: false }).yt, true);
  assert.deepEqual(changes(on, { yt: false, meta: false }), []);
  assert.deepEqual(changes(forced, { yt: true }), savedDetails(forced).yt ? [] : ['yt']);
  assert.equal(values(tagged(1), {}).paid, false);
});

test('read only, with one sentence why', () => {
  const post = (platform, state) => ({ platform, state });
  assert.equal(lockOf({ posts: [], settled: false, stopped: false, itemState: 'review_required' }), '');
  assert.equal(lockOf({ posts: [post('youtube', 'published')], settled: true }), 'This video is already posted, so these can no longer change it.');
  assert.equal(lockOf({ posts: [], itemState: 'published' }), 'This video is already posted, so these can no longer change it.');
  assert.match(lockOf({ posts: [post('youtube', 'scheduled_remote')] }), /^YouTube already holds this video/);
  assert.match(lockOf({ posts: [post('instagram', 'uploading')] }), /^This video is being sent to Instagram now/);
  assert.match(lockOf({ posts: [post('instagram', 'needs_reconciliation')] }), /does not know yet if Instagram took this video/);
  assert.equal(lockOf({ posts: [], stopped: true }), 'This video will not be posted, so these stay as they are.');
  assert.equal(lockOf({ posts: [post('youtube', 'scheduled')] }), '', 'a waiting post is cancelled by a save, not locked');
});

test('posted on one platform only: a change does not reach that one', () => {
  assert.equal(partNote([{ key: 'youtube', sent: true }, { key: 'instagram', sent: false }]), 'A change here does not reach YouTube.');
  assert.equal(partNote([{ key: 'youtube', sent: true }, { key: 'instagram', sent: true }]), 'A change here does not reach Instagram and YouTube.');
  assert.equal(partNote([{ key: 'instagram', sent: false }]), '');
});

test('the question before saving an approved video names what it costs', () => {
  assert.deepEqual(askLines({ changed: ['tags'], posts: [] }), ['Your OK is taken back. Approve the video again before it posts.']);
  assert.deepEqual(askLines({ changed: ['cover'], posts: [{ platform: 'youtube', state: 'scheduled' }, { platform: 'instagram', state: 'pending' }, { platform: 'youtube', state: 'failed' }] }), [
    'Your OK is taken back. Approve the video again before it posts.',
    'The waiting posts are cancelled: Instagram and YouTube. Choose their time again after your OK.',
    'The video is made again.',
  ]);
});

test('unsaved changes hold the post button, and only a button that was on', () => {
  const on = Object.freeze({ label: 'Schedule', disabled: false, reason: '', body: {} });
  assert.deepEqual(holdFor(on, true), { label: 'Schedule', disabled: true, reason: 'Save or undo your changes in "Before it goes out" first.', body: null });
  assert.equal(holdFor(on, false), on);
  const off = Object.freeze({ disabled: true, reason: 'x', body: null });
  assert.equal(holdFor(off, true), off);
});

test('the last spoken line is the script line that asks for something', () => {
  const pkg = REAL();
  assert.equal(spokenEnd(pkg), pkg.scenes.find((s) => s.role === 'cta').narration);
});

// The old editor renames and clears the partner without touching the words: the words decide what a viewer reads.
const worded = (sponsorship, ...paid) => {
  const pkg = withAi(REAL(), { sponsorship });
  const put = (text) => `${text}${paid.map((p) => `\n\n${p}`).join('')}`;
  const { youtube, instagram } = pkg.platforms;
  return { ...pkg, platforms: { ...pkg.platforms, youtube: { ...youtube, description: put(youtube.description) }, instagram: { ...instagram, caption: put(instagram.caption) } } };
};
const paidIn = (pkg) => [pkg.platforms.instagram.caption, pkg.platforms.youtube.description].map((t) => t.split('\n').filter((l) => /paid partnership:/i.test(l)));

test('a paid line that is not the saved partner is said in the closed sentence, never "No paid partnership."', () => {
  const cleared = summary(worded(null, 'Paid partnership: Oldco'), BOTH).lines;
  assert.equal(cleared.at(-1), 'The words still say "Paid partnership: Oldco", but no partner is saved here.');
  assert.ok(!cleared.includes('No paid partnership.'));
  const renamed = summary(worded('Acme', 'paid Partnership: Oldco'), BOTH).lines;
  assert.deepEqual(renamed.slice(-2), ['Paid partnership with Acme: switch on the paid label yourself.', 'The words also say "Paid partnership: Oldco".']);
  assert.equal(summary(worded('Acme', 'PAID PARTNERSHIP: acme'), BOTH).lines.at(-1), 'Paid partnership with Acme: switch on the paid label yourself.', 'the same partner in other capitals is that partner');
});

test('writing the paid line leaves exactly one, whatever stood there, in the caption and the description', () => {
  const pkg = freeze(worded('Acme', 'Paid partnership: Oldco', 'paid partnership: acme'));
  assert.deepEqual(changes(pkg, { writeLine: true }), ['partner']);
  const next = buildPackage(pkg, { writeLine: true }).pkg;
  assert.deepEqual(paidIn(next), [['Paid partnership: Acme'], ['Paid partnership: Acme']]);
  assert.doesNotMatch(next.platforms.youtube.description, /\n\n\n/);
  assert.deepEqual(changes(next, { writeLine: true }), [], 'nothing left to write');
  assert.deepEqual(paidIn(buildPackage(pkg, { paid: false }).pkg), [[], []]);
  assert.deepEqual(paidIn(buildPackage(worded(null, 'Paid Partnership: Oldco'), { paid: true, partner: 'Bolt' }).pkg), [['Paid partnership: Bolt'], ['Paid partnership: Bolt']]);
});

test('a line left in the words with no partner saved can be taken out, and the other words stay as they were', () => {
  const clean = REAL();
  const pkg = worded(null, 'Paid partnership: Oldco');
  const next = buildPackage(pkg, { writeLine: true }).pkg;
  assert.equal(next.platforms.instagram.caption, clean.platforms.instagram.caption);
  assert.equal(next.platforms.youtube.description, clean.platforms.youtube.description);
  assert.equal(next.disclosures.sponsorship, null);
});

// The draft he holds while the video may change elsewhere: only what differs, each over the saved value it was made on.
const EMPTY = Object.freeze({ draft: {}, base: {} });
const covered = (pkg, text) => ({ ...pkg, cover: { ...pkg.cover, text } });

test('a draft holds only what differs from the saved value', () => {
  const pkg = tagged(2);
  const on = drafted(pkg, EMPTY, { yt: true });
  assert.deepEqual(on, { draft: { yt: true }, base: { yt: false } });
  assert.deepEqual(drafted(pkg, on, { yt: false }), EMPTY);
  assert.deepEqual(drafted(pkg, EMPTY, { tags: tagDraft(savedDetails(pkg).tags, ['tag 0', 'tag 1']), cover: savedDetails(pkg).cover, writeLine: true }), EMPTY);
});

test('tags are kept as added and removed ones, and go on top of the list as it is saved now', () => {
  const tags = (list) => ({ ...tagged(0), platforms: { ...tagged(0).platforms, youtube: { ...tagged(0).platforms.youtube, tags: list } } });
  const mine = drafted(tags(['one', 'two']), EMPTY, { tags: tagDraft(['one', 'two'], ['two', 'three']) });
  assert.deepEqual(mine.draft.tags, { added: ['three'], removed: ['one'] });
  const later = tags(['one', 'two', 'four']); // someone else added one meanwhile
  assert.deepEqual(values(later, mine.draft).tags, ['two', 'four', 'three']);
  assert.deepEqual(conflicts(later, mine), []);
  assert.deepEqual(drafted(tags(['two', 'three']), mine, {}), EMPTY, 'saved elsewhere exactly as he had it: nothing left');
  const full = tags(Array.from({ length: 15 }, (_, i) => `t${i}`));
  assert.equal(buildPackage(full, { tags: { added: ['one more'], removed: [] } }).error, 'YouTube takes 15 tags here. Take one off first.');
});

test('a field whose saved value changed meanwhile is a choice between both, never a silent overwrite', () => {
  const pkg = covered(REAL(), 'Old words');
  const mine = drafted(pkg, EMPTY, { cover: 'My words', yt: true });
  assert.deepEqual(conflicts(pkg, mine), []);
  const theirs = covered(pkg, 'Their words');
  assert.deepEqual(conflicts(theirs, drafted(theirs, mine, {})), ['cover']);
  const kept = keepMine(theirs, mine, 'cover');
  assert.deepEqual(conflicts(theirs, kept), []);
  assert.equal(values(theirs, kept.draft).cover, 'My words');
  const given = useSaved(mine, 'cover');
  assert.deepEqual(given, { draft: { yt: true }, base: { yt: false } });
  assert.equal(values(theirs, given.draft).cover, 'Their words');
});

test('paid partnership is one choice: the switch and the name together', () => {
  const pkg = REAL();
  const mine = drafted(pkg, EMPTY, { paid: true, partner: 'Acme' });
  const theirs = withAi(pkg, { sponsorship: 'Bolt' });
  assert.deepEqual(conflicts(theirs, mine), ['partner']);
  assert.deepEqual(useSaved(mine, 'partner'), EMPTY);
  assert.deepEqual(conflicts(theirs, keepMine(theirs, mine, 'partner')), []);
});

test('the closed sentence says "already has this video" in place of the values of a platform that has it', () => {
  const pkg = withAi(tagged(2), { syntheticVoice: true, syntheticPresenter: false, syntheticVideo: false, sponsorship: null });
  const bare = { ...pkg, platforms: { ...pkg.platforms, instagram: { ...pkg.platforms.instagram, isAiGenerated: false } } };
  assert.deepEqual(summary(bare, BOTH, ['youtube']).lines.slice(0, 2), ['YouTube already has this video.', 'Instagram and Facebook: not marked as AI made.']);
  const two = summary(bare, BOTH, ['instagram', 'youtube']);
  assert.deepEqual(two.lines.slice(0, 2), ['Instagram and YouTube already have this video.', 'Facebook: not marked as AI made.']);
  assert.match(two.warnings[0], /but Facebook is not told/);
  assert.deepEqual(summary(bare, BOTH, ['instagram', 'youtube', 'facebook']).lines, ['Instagram, YouTube, and Facebook already have this video.', 'No paid partnership.']);
  assert.deepEqual(summary(bare, BOTH, ['instagram', 'youtube', 'facebook']).warnings, []);
});

test('a saved partner with spare spaces is not a change of his', () => {
  const pkg = withAi(REAL(), { sponsorship: 'Acme ' });
  assert.deepEqual(changes(pkg, {}), []);
  assert.deepEqual(changes(pkg, { partner: 'Acme' }), []);
  assert.equal(savedDetails(pkg).partner, 'Acme');
});

test('where both labels must be on and one is not, the warning stands even for a video that does not go there', () => {
  const pkg = withAi(tagged(1), { syntheticPresenter: true, syntheticVideo: false });
  const metaOnly = { ...pkg, platforms: { ...pkg.platforms, instagram: { ...pkg.platforms.instagram, isAiGenerated: true }, youtube: { ...pkg.platforms.youtube, containsSyntheticMedia: false } } };
  assert.match(summary(metaOnly, { youtube: false, meta: ['instagram'] }).warnings[0], /both labels must be on/);
});

test('which presses would post now: "Post it now" and "Try again", at the button and at its yes', () => {
  assert.equal(sendsNow({ catchKind: 'open' }), true);
  assert.equal(sendsNow({ catchKind: 'go' }), true);
  assert.equal(sendsNow({ catchKind: 'no' }), false);
  assert.equal(sendsNow({ afterKind: 'tryAgain' }), true);
  assert.equal(sendsNow({ afterKind: 'go', open: 'tryAgain' }), true);
  assert.equal(sendsNow({ afterKind: 'repeat', open: 'tryAgain' }), true);
  assert.equal(sendsNow({ afterKind: 'go', open: 'postedMyself' }), false, 'writing down a link sends nothing');
  assert.equal(sendsNow({ afterKind: 'no', open: 'tryAgain' }), false);
  assert.equal(sendsNow({}), false);
});

const partnered = (name, extra = {}) => {
  const pkg = REAL();
  const line = name ? `\n\nPaid partnership: ${name}` : '';
  const { youtube, instagram } = pkg.platforms;
  return { ...pkg, ...extra, disclosures: { ...pkg.disclosures, sponsorship: name || null }, platforms: { ...pkg.platforms, youtube: { ...youtube, description: `About it.${line}` }, instagram: { ...instagram, caption: `Words.${line}` } } };
};

test('a typed partner name keeps paid on when paid was switched off elsewhere: both values are shown, "Keep mine" saves his', () => {
  const made = drafted(partnered('Oldco'), {}, { partner: 'Mineco' });
  const now = partnered('');
  const after = drafted(now, made);
  assert.equal(values(now, after.draft).paid, true);
  assert.deepEqual(conflicts(now, after), ['partner']);
  const kept = keepMine(now, after, 'partner');
  assert.deepEqual(conflicts(now, kept), []);
  assert.deepEqual(changes(now, kept.draft), ['partner']);
  assert.equal(buildPackage(now, kept.draft).pkg.disclosures.sponsorship, 'Mineco');
  const theirs = useSaved(after, 'partner');
  assert.equal(values(now, theirs.draft).paid, false);
});

test('the paid switch still turns off after he typed a name on an unpaid video', () => {
  const pkg = partnered('');
  const on = drafted(pkg, {}, { paid: true });
  const named = drafted(pkg, on, { partner: 'Mineco' });
  const off = drafted(pkg, named, { paid: false });
  assert.equal(values(pkg, off.draft).paid, false);
  assert.deepEqual(changes(pkg, off.draft), []);
  assert.equal(values(pkg, drafted(pkg, off, { paid: true }).draft).partner, 'Mineco', 'his typing is still there');
});

test('switching paid off asks before it removes a partner he never saw', () => {
  const off = drafted(partnered('Oldco'), {}, { paid: false });
  const now = partnered('Newco');
  const after = drafted(now, off);
  assert.deepEqual(conflicts(now, after), ['partner']);
  assert.deepEqual(conflicts(now, keepMine(now, after, 'partner')), []);
  assert.equal(buildPackage(now, keepMine(now, after, 'partner').draft).pkg.disclosures.sponsorship, null);
  assert.equal(values(now, useSaved(after, 'partner').draft).partner, 'Newco');
  assert.deepEqual(conflicts(partnered('Oldco'), off), [], 'the same partner as he saw: no question');
});

test('a trailing space is not a change made somewhere else: cover words, last line and partner that are now saved are no draft', () => {
  const before = partnered('Oldco');
  const typed = drafted(before, {}, { cover: 'New words ', ctaText: ' Follow for more ', partner: 'Mineco ' });
  const saved = partnered('Mineco', { cover: { ...before.cover, text: 'New words' }, cta: { ...before.cta, text: 'Follow for more' } });
  assert.deepEqual(conflicts(saved, typed), []);
  assert.deepEqual(drafted(saved, typed), { draft: {}, base: {} });
});

test('the paid line goes before a last line of hashtags with commas or Hindi letters, not after it', () => {
  for (const tags of ['#ai, #tools', '#हिंदी #ai']) {
    const pkg = partnered('');
    const from = { ...pkg, platforms: { ...pkg.platforms, instagram: { ...pkg.platforms.instagram, caption: `Words.\n\n${tags}` } } };
    const { pkg: out } = buildPackage(from, { paid: true, partner: 'Acme' });
    assert.equal(out.platforms.instagram.caption, `Words.\n\nPaid partnership: Acme\n\n${tags}`);
  }
});
