// 7 Dec: a video whose voice is not an engine the app can speak with (the narration is to come from a recording or from "AI voice video")
// stopped its render with "Uploaded narration is handled separately", which says nothing to the creator. The message now says the video has
// no voice yet and what to press; the error class (MissingRequirementError, code missing_requirement) is the same, so every caller still
// treats it as a missing requirement. The video page (public/js/no-voice.js isNoVoice) matches this very sentence.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/tts-no-voice-message.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { synthesiseScenes } from '../src/media/tts.js';
import { MissingRequirementError } from '../src/core/errors.js';

const run = () => synthesiseScenes({
  scenes: [{ id: 's1', narration: 'Hello there.' }], dir: os.tmpdir(), db: null, secrets: null, jobId: null, contentId: 'c1',
  settings: { production: { voice: { provider: 'upload' } } },
});

test('a video with no voice says so and what to press, and stays a MissingRequirementError', async () => {
  await assert.rejects(run, (err) => {
    assert.ok(err instanceof MissingRequirementError, 'the class is kept');
    assert.equal(err.code, 'missing_requirement');
    assert.equal(err.status, 412);
    assert.match(err.message, /^This video has no voice yet\./);
    assert.match(err.message, /AI voice video/, 'it names the button that makes the voice');
    assert.match(err.message, /Record yourself/, 'and the button that records it');
    assert.doesNotMatch(err.message, /Uploaded narration|handled separately/i, 'the old words are gone');
    assert.ok(err.message.length <= 140, 'it fits whole in the 160 characters the video keeps of a render failure');
    assert.match(err.hint, /AI voice video/);
    return true;
  });
});
