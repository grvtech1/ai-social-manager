// Every video says, in plain words, who acts next and what exactly to do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextStep, stateLabel } from '../src/content/next-step.js';

const item = (state, extra = {}) => ({ id: 'cnt_1', state, state_reason: null, ...extra });
const qc = (checks, result = 'warn') => ({ result, render_id: 'rnd_1', checks });

test('waiting for a recording: you record, with the expected length', () => {
  const s = nextStep({ item: item('scripted', { state_reason: 'Waiting for your camera clip' }), estimate: { seconds: 48, fits: true } });
  assert.equal(s.who, 'you');
  assert.match(s.text, /^Camera clip/);
  assert.match(s.text, /48 s/);
  assert.equal(s.action, 'record');
});

test('working: the app is on it', () => {
  const s = nextStep({ item: item('scripted'), jobs: [{ type: 'content.render', status: 'running' }] });
  assert.equal(s.who, 'app');
  assert.match(s.text, /Video rendering/i);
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
  assert.match(ready.text, /2 checks/);
  assert.match(ready.text, /approve/i);
  assert.equal(ready.action, 'approve');
});

test('approved in export mode: export, upload, then record the link; published: the numbers', () => {
  const s = nextStep({ item: item('approved'), mode: 'export_only' });
  assert.match(s.text, /Export/i);
  assert.match(s.text, /YouTube and Instagram/);
  assert.match(s.text, /Record manual post/);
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
  assert.match(s.text, /QC/);
  assert.doesNotMatch(s.text, /Rendering/);
});

// Every message must be a plain-English, non-empty string with a known who/action shape.
test('every state message is a non-empty plain-English string', () => {
  // draft (idea state)
  const draft = nextStep({ item: item('idea') });
  assert.ok(draft.text.length > 0, `idea: text is empty`);
  assert.ok(['you', 'app', 'done'].includes(draft.who), `idea: unexpected who="${draft.who}"`);

  // scripted — recording still needed
  const recordNeeded = nextStep({ item: item('scripted', { state_reason: 'Waiting for your camera clip' }) });
  assert.ok(recordNeeded.text.length > 0, `scripted+recording: text is empty`);

  // scripted — no recording needed, no active job
  const scripted = nextStep({ item: item('scripted') });
  assert.ok(scripted.text.length > 0, `scripted: text is empty`);

  // rendered — no job running
  const rendered = nextStep({ item: item('rendered') });
  assert.ok(rendered.text.length > 0, `rendered: text is empty`);

  // review_required — qc done, no fails, open manual check
  const reviewing = nextStep({
    item: item('review_required'),
    render: { id: 'rnd_1' },
    qc: qc([{ id: 'x', status: 'warn', label: 'y' }]),
  });
  assert.ok(reviewing.text.length > 0, `review_required: text is empty`);

  // approved — export-only mode
  const approved = nextStep({ item: item('approved'), mode: 'export_only' });
  assert.ok(approved.text.length > 0, `approved: text is empty`);

  // scheduled
  const scheduled = nextStep({ item: item('scheduled') });
  assert.ok(scheduled.text.length > 0, `scheduled: text is empty`);

  // published — all platforms confirmed
  const publishedAll = nextStep({
    item: item('published'),
    posts: [{ platform: 'youtube', state: 'published' }, { platform: 'instagram', state: 'published' }],
    due: [],
  });
  assert.ok(publishedAll.text.length > 0, `published all: text is empty`);

  // published — one platform still missing
  const publishedMissing = nextStep({
    item: item('published'),
    posts: [{ platform: 'youtube', state: 'published' }],
    due: [],
  });
  assert.ok(publishedMissing.text.length > 0, `published missing: text is empty`);

  // failed
  const failed = nextStep({ item: item('failed', { state_reason: 'disk full' }) });
  assert.ok(failed.text.length > 0, `failed: text is empty`);
});

// 7 Dec: a failed video with no voice: "Try again" would fail again, so the step says what is missing and opens the AI voice tool.
test('failed with no voice: it says so in plain words and the button opens AI voice video, not a retry', () => {
  for (const reason of ['Render failed: Uploaded narration is handled separately', 'Render failed: This video has no voice yet. Press "AI voice video" or "Record yourself", then make the video again.', 'Render failed: No AI voice for this version yet']) {
    const s = nextStep({ item: item('failed', { state_reason: reason }) });
    assert.equal(s.who, 'you', reason);
    assert.equal(s.text, 'This video has no voice yet. Make the AI voice, or record it yourself.', reason);
    assert.equal(s.action, 'aivoice', reason);
  }
});

test('failed for any other reason: the old step (the reason, then Try again)', () => {
  const s = nextStep({ item: item('failed', { state_reason: 'Render failed: ffmpeg stopped at 12 s' }) });
  assert.equal(s.text, 'Something failed: Render failed: ffmpeg stopped at 12 s. Check job error, then retry.');
  assert.equal(s.action, 'regen');
});
