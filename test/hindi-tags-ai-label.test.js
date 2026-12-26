import { test } from 'node:test';
import assert from 'node:assert/strict';
import { instagramMeta } from '../src/scripting/platform.js';
import { withDisclosures } from '../src/content/presenter.js';
import { addTag } from '../public/v2/features/posts/posts.api.js';

const HINDI = '#हिन्दी'; // a tag with vowel signs
const none = { syntheticVoice: false, aiGeneratedVisuals: false, syntheticPresenter: false, syntheticVideo: false };
const pkg = (disclosures, isAiGenerated) => ({
  disclosures,
  platforms: { youtube: { description: 'd', containsSyntheticMedia: false }, instagram: { caption: 'c', isAiGenerated } },
});
const labelAfter = (from, on, patch) => withDisclosures(pkg({ ...none, ...from }, on), patch).platforms.instagram.isAiGenerated;

test('a Hindi hashtag with vowel signs is kept, in a video caption and in a picture post', () => {
  const made = instagramMeta({ hook: 'h', takeaway: 't', cta: 'c', sources: [], disclosures: none, hashtags: ['#AI', HINDI, '#two words', '#'], maxHashtags: 5 });
  assert.deepEqual(made.hashtags, ['#AI', HINDI]);
  assert.deepEqual(addTag(['#AI'], HINDI.slice(1)).tags, ['#AI', HINDI]);
  assert.ok(addTag(['#AI'], 'ि').error, 'a vowel sign alone is no tag');
});

test('the AI label he put on by hand stays when the presenter or the voice changes', () => {
  assert.equal(labelAfter({}, true, { syntheticVoice: false }), true);
  assert.equal(labelAfter({}, false, { syntheticVoice: true }), true);
  assert.equal(labelAfter({ syntheticVoice: true }, true, { syntheticVoice: false }), false, 'a label only the app put on goes with its reason');
  assert.equal(labelAfter({}, false, { ownVoice: true }), false);
});
