// Every video says, in plain words, who acts next and what exactly to do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextStep, stateLabel } from '../src/content/next-step.js';

const item = (state, extra = {}) => ({ id: 'cnt_1', state, state_reason: null, ...extra });
const qc = (checks, result = 'warn') => ({ result, render_id: 'rnd_1', checks });

test('waiting for a recording: you record, with the expected length', () => {
  const s = nextStep({ item: item('scripted', { state_reason: 'Waiting for your camera clip' }), estimate: { seconds: 48, fits: true } });
  assert.equal(s.who, 'you');
  assert.match(s.text, /^Camera clip record karo/);
  assert.match(s.text, /48 s/);
  assert.equal(s.action, 'record');
});

test('working: the app is on it', () => {
  const s = nextStep({ item: item('scripted'), jobs: [{ type: 'content.render', status: 'running' }] });
  assert.equal(s.who, 'app');
  assert.match(s.text, /render ho raha/i);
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
  assert.match(ready.text, /approve karo/i);
  assert.equal(ready.action, 'approve');
});

test('approved in export mode: export, upload, then record the link; published: the numbers', () => {
  const s = nextStep({ item: item('approved'), mode: 'export_only' });
  assert.match(s.text, /export karo/i);
  assert.match(s.text, /YouTube aur Instagram/);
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

// Every message must feel Hinglish — no long English-only sentences.
// Heuristic: the text contains at least one unambiguous Hinglish marker word.
const HINGLISH_MARKER = /\b(karo|taiyaar|nahi|phir|abhi|chalao|hua|dekho|banao|ruka|hain|aayenge|daalo|kholke|lagbhag|rakho)\b|^(Sab|Koi|Ye|Kuch|Nayi)\b/i;
const hasHinglish = msg => HINGLISH_MARKER.test(msg);

test('every state message contains at least one Hinglish marker word', () => {
  // draft (idea state)
  const draft = nextStep({ item: item('idea') });
  assert.ok(hasHinglish(draft.text), `idea: "${draft.text}"`);

  // scripted — recording still needed
  const recordNeeded = nextStep({ item: item('scripted', { state_reason: 'Waiting for your camera clip' }) });
  assert.ok(hasHinglish(recordNeeded.text), `scripted+recording: "${recordNeeded.text}"`);

  // scripted — no recording needed, no active job
  const scripted = nextStep({ item: item('scripted') });
  assert.ok(hasHinglish(scripted.text), `scripted: "${scripted.text}"`);

  // rendered — no job running
  const rendered = nextStep({ item: item('rendered') });
  assert.ok(hasHinglish(rendered.text), `rendered: "${rendered.text}"`);

  // review_required — qc done, no fails, open manual check
  const reviewing = nextStep({
    item: item('review_required'),
    render: { id: 'rnd_1' },
    qc: qc([{ id: 'x', status: 'warn', label: 'y' }]),
  });
  assert.ok(hasHinglish(reviewing.text), `review_required: "${reviewing.text}"`);

  // approved — export-only mode
  const approved = nextStep({ item: item('approved'), mode: 'export_only' });
  assert.ok(hasHinglish(approved.text), `approved: "${approved.text}"`);

  // scheduled
  const scheduled = nextStep({ item: item('scheduled') });
  assert.ok(hasHinglish(scheduled.text), `scheduled: "${scheduled.text}"`);

  // published — all platforms confirmed
  const publishedAll = nextStep({
    item: item('published'),
    posts: [{ platform: 'youtube', state: 'published' }, { platform: 'instagram', state: 'published' }],
    due: [],
  });
  assert.ok(hasHinglish(publishedAll.text), `published all: "${publishedAll.text}"`);

  // published — one platform still missing
  const publishedMissing = nextStep({
    item: item('published'),
    posts: [{ platform: 'youtube', state: 'published' }],
    due: [],
  });
  assert.ok(hasHinglish(publishedMissing.text), `published missing: "${publishedMissing.text}"`);

  // failed
  const failed = nextStep({ item: item('failed', { state_reason: 'disk full' }) });
  assert.ok(hasHinglish(failed.text), `failed: "${failed.text}"`);
});
