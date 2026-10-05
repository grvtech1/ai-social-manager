// Every video says, in plain words, who acts next and what exactly to do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextStep, stateLabel } from '../src/content/next-step.js';

const item = (state, extra = {}) => ({ id: 'cnt_1', state, state_reason: null, ...extra });
const qc = (checks, result = 'warn') => ({ result, render_id: 'rnd_1', checks });

test('waiting for a recording: you record, with the expected length', () => {
  const s = nextStep({ item: item('scripted', { state_reason: 'Waiting for your camera clip' }), estimate: { seconds: 48, fits: true } });
  assert.equal(s.who, 'you');
  assert.match(s.text, /Record your camera clip/);
  assert.match(s.text, /about 48 s/);
  assert.equal(s.action, 'record');
});

test('working: the app is on it', () => {
  const s = nextStep({ item: item('scripted'), jobs: [{ type: 'content.render', status: 'running' }] });
  assert.equal(s.who, 'app');
  assert.match(s.text, /Rendering/);
});

test('in review: a blocking check comes first, named with its fix', () => {
  const checks = [
    { id: 'privacy.media', status: 'fail', label: 'Screenshots privacy-checked', detail: 'Not yet privacy-checked: crop-feedback.png, crop-source.png.', fix: 'Watch the recording for names…' },
    { id: 'presenter.review', status: 'manual', label: 'Watch the presenter', detail: '', fix: '' },
  ];
  const s = nextStep({ item: item('review_required'), render: { id: 'rnd_1' }, qc: qc(checks, 'fail') });
  assert.equal(s.who, 'you');
  assert.match(s.text, /crop-feedback\.png, crop-source\.png/);
  const ready = nextStep({ item: item('review_required'), render: { id: 'rnd_1' }, qc: qc([checks[1], { id: 'x', status: 'warn', label: 'y' }]) });
  assert.match(ready.text, /Watch the video, tick the 2 checks and approve/);
  assert.equal(ready.action, 'approve');
});

test('approved in export mode: export, upload, then record the link; published: the numbers', () => {
  const s = nextStep({ item: item('approved'), mode: 'export_only' });
  assert.match(s.text, /Export the package, upload it to YouTube and Instagram, then "Record manual post"/);
  const posted = nextStep({ item: item('published'), posts: [{ platform: 'youtube', state: 'published' }, { platform: 'instagram', state: 'published' }], due: [{ label: '24h', platform: 'youtube' }] });
  assert.match(posted.text, /24h numbers/);
  assert.equal(posted.action, 'numbers');
  assert.equal(nextStep({ item: item('published'), posts: [{ platform: 'youtube', state: 'published' }, { platform: 'instagram', state: 'published' }], due: [] }).who, 'done');
  assert.match(nextStep({ item: item('published'), posts: [{ platform: 'youtube', state: 'published' }], due: [] }).text, /Instagram/, 'one platform still to post');
});

test('state names read as plain words', () => {
  assert.equal(stateLabel('review_required'), 'ready for your review');
  assert.equal(stateLabel('scripted'), 'script ready');
  assert.equal(stateLabel('something_new'), 'something new');
});

test('rendered: the checks are running, not the render', () => {
  const s = nextStep({ item: item('rendered'), jobs: [{ type: 'content.qc', status: 'running' }] });
  assert.equal(s.who, 'app');
  assert.match(s.text, /quality checks/);
  assert.doesNotMatch(s.text, /Rendering/);
});
