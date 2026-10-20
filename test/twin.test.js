// The AI twin: an avatar clip made from a real recording of you, speaking with your cloned voice.
// It may stand in the studio like a camera clip, and it is always disclosed as AI (presenter
// and voice), on screen and on both platforms.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPresenter } from '../src/content/presenter.js';
import { ownRecordedVoice } from '../src/qc/run.js';

const pkg = {
  presenter: { mode: 'camera', assetId: 'ast_camera01', focusY: 0.38, background: 'studio', studioGrade: 'clear' },
  disclosures: { syntheticVoice: false, aiGeneratedVisuals: false, illustrativeVisuals: false, syntheticPresenter: false, syntheticVideo: false, virtualBackground: true, stockFootage: null, sponsorship: null, notes: [] },
  scenes: [],
  platforms: { youtube: { title: 't', description: 'Body.', tags: [], containsSyntheticMedia: false }, instagram: { caption: 'Body.', hashtags: [] } },
};

test('an AI twin keeps the studio, and its cloned voice and presenter are disclosed', () => {
  const twin = applyPresenter(pkg, { mode: 'avatar', assetId: 'ast_twin0001', focusY: 0.38, clonedVoice: true });
  assert.deepEqual([twin.presenter.background, twin.presenter.studioGrade], ['studio', 'clear'], 'carried over from the camera version');
  assert.equal(twin.disclosures.syntheticPresenter, true);
  assert.equal(twin.disclosures.syntheticVoice, true, 'a cloned voice is a synthetic voice even though it comes from the clip');
  assert.equal(twin.disclosures.virtualBackground, true);
  assert.equal(twin.disclosures.aiTwin, true);
  const yt = twin.platforms.youtube;
  assert.match(yt.description, /my AI twin: my real face from an earlier recording, with lip movements made by AI, speaking an AI clone of my own voice/);
  assert.match(yt.description, /The studio background is added digitally.$/m);
  assert.doesNotMatch(yt.description, /video and voice are real|made from my own photo|text-to-speech/, 'no sentence that would be untrue for a twin');
  assert.equal(yt.containsSyntheticMedia, true);
  assert.equal(twin.platforms.instagram.isAiGenerated, true);
  // Back to a real camera clip: the twin sentence goes, the real-video sentence returns.
  const real = applyPresenter(twin, { mode: 'camera', assetId: 'ast_camera01' });
  assert.equal(real.disclosures.aiTwin, false);
  assert.doesNotMatch(real.platforms.youtube.description, /AI twin/);
  assert.match(real.platforms.youtube.description, /the video and voice are real/);
});

test('an avatar clip with your own recorded voice is not called a synthetic voice; a camera clip never is', () => {
  const ownVoiceAvatar = applyPresenter(pkg, { mode: 'avatar', assetId: 'ast_avatar01' });
  assert.equal(ownVoiceAvatar.disclosures.syntheticPresenter, true);
  assert.equal(ownVoiceAvatar.disclosures.syntheticVoice, false);
  const camera = applyPresenter(pkg, { mode: 'camera', assetId: 'ast_camera01' });
  assert.equal(camera.disclosures.syntheticVoice, false);
  assert.equal(camera.disclosures.syntheticPresenter, false);
  const photo = applyPresenter(pkg, { mode: 'photo', assetId: 'ast_photo001' });
  assert.equal(photo.presenter.background, undefined, 'a photo presenter has no studio cut-out');
});

test('a disclosure sentence left behind by a script edit is removed on the next presenter change', () => {
  // The script was edited by hand: the AI-clips flag is off, but its sentence is still in the text.
  const stale = '\n\nSome video clips are AI-generated (Google Veo) and labelled on screen.';
  const edited = { ...pkg, platforms: { youtube: { ...pkg.platforms.youtube, description: `Body.${stale}` }, instagram: { ...pkg.platforms.instagram, caption: `Body.${stale}` } } };
  const twin = applyPresenter(edited, { mode: 'avatar', assetId: 'ast_twin0001', focusY: 0.38, clonedVoice: true });
  for (const text of [twin.platforms.youtube.description, twin.platforms.instagram.caption]) {
    assert.doesNotMatch(text, /Google Veo/);
    assert.match(text, /^Body\.\n\nThe presenter is my AI twin/);
  }
});

test('a saved script\'s old "Google Veo" sentence becomes the engine-free one, exactly once', () => {
  const old = 'Some video clips are AI-generated (Google Veo) and labelled on screen.';
  const saved = { ...pkg, disclosures: { ...pkg.disclosures, syntheticVideo: true }, platforms: { youtube: { ...pkg.platforms.youtube, description: `Body.\n\n${old}` }, instagram: { ...pkg.platforms.instagram, caption: `Body.\n\n${old}` } } };
  const next = applyPresenter(saved, { mode: 'camera', assetId: 'ast_camera01' });
  for (const text of [next.platforms.youtube.description, next.platforms.instagram.caption]) {
    assert.doesNotMatch(text, /Google Veo/);
    assert.equal(text.split('Some video clips are AI-generated and labelled on screen.').length - 1, 1);
  }
});

test('QC: an AI twin speaks a cloned voice, so "synthetic voice" in its descriptions is right', () => {
  const twin = applyPresenter(pkg, { mode: 'avatar', assetId: 'ast_twin0001', focusY: 0.38, clonedVoice: true });
  assert.equal(ownRecordedVoice({ tts_provider: 'avatar' }, twin), false);
  const ownVoiceAvatar = applyPresenter(pkg, { mode: 'avatar', assetId: 'ast_avatar01' });
  assert.equal(ownRecordedVoice({ tts_provider: 'avatar' }, ownVoiceAvatar), true, 'an avatar that speaks your recording');
  assert.equal(ownRecordedVoice({ tts_provider: 'camera' }, pkg), true);
  assert.equal(ownRecordedVoice({ tts_provider: 'kokoro' }, pkg), false);
});
