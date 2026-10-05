import test from 'node:test';
import assert from 'node:assert/strict';
import { nextStep, productionWorkflow } from '../src/content/next-step.js';

const item = (state, extra = {}) => ({ state, current_version_id: 'v2', approved_version_id: null, targetPlatforms: ['youtube'], ...extra });
test('ready inputs with no active job give a preview action, not imaginary progress', () => {
  const value = item('scripted', { state_reason: 'Waiting for your camera clip' });
  assert.equal(nextStep({ item: value, recordingNeeded: null }).action, 'render');
  assert.equal(nextStep({ item: value, recordingNeeded: 'your camera clip' }).action, 'record');
  assert.equal(nextStep({ item: item('researched'), jobs: [] }).action, 'script');
  assert.equal(nextStep({ item: item('rendered'), jobs: [] }).action, 'qc');
});
test('queued work is actionable when the worker is paused or cancellation is pending', () => {
  const jobs = [{ type: 'content.render', status: 'queued' }];
  const context = { item: item('scripted'), recordingNeeded: null, jobs };
  assert.equal(nextStep(context).who, 'app');
  assert.equal(nextStep({ ...context, ops: { paused: { worker: true } } }).action, 'operations');
  assert.equal(nextStep({ ...context, worker: { running: false } }).action, 'operations');
  assert.equal(nextStep({ ...context, worker: { running: true, current: { cancelling: true } } }).action, 'operations');
});
test('latest render needs its own QC; a successful older report cannot lead to approval', () => {
  const context = { item: item('review_required'), render: { id: 'new' }, qc: { render_id: 'old', checks: [] } };
  assert.equal(nextStep(context).action, 'qc');
  assert.equal(nextStep({ ...context, qc: { render_id: 'new', checks: [] } }).action, 'approve');
  assert.equal(nextStep({ ...context, qc: { render_id: 'new', result: 'fail', checks: [] } }).action, 'qc', 'an unexplained failing report cannot offer approval');
});
test('only confirmed current-version publication on selected destinations counts', () => {
  const value = item('published');
  const post = { platform: 'youtube', state: 'published', version_id: 'v2' };
  assert.equal(nextStep({ item: value, posts: [post] }).who, 'done');
  for (const bad of [{ ...post, version_id: 'v1' }, { ...post, platform: 'instagram' }, { ...post, state: undefined }, { ...post, state: 'cancelled' }]) {
    assert.equal(nextStep({ item: value, posts: [bad] }).action, 'manual');
  }
  assert.equal(nextStep({ item: value, posts: [{ ...post, state: 'needs_reconciliation' }] }).action, 'posts');
  assert.equal(nextStep({ item: value, posts: [{ ...post, state: 'processing_remote' }] }).who, 'you');
  assert.equal(nextStep({ item: value, posts: [post], due: [{ platform: 'youtube', label: '24h' }] }).action, 'numbers');
});
test('publishing guidance checks enabled and connected targets but preserves manual export', () => {
  const value = item('approved', { approved_version_id: 'v2' });
  assert.equal(nextStep({ item: value, mode: 'publish_approved', accounts: {} }).action, 'connections');
  assert.equal(nextStep({ item: value, mode: 'publish_approved', accounts: { youtube: { status: 'connected' } } }).action, 'publish');
  assert.equal(nextStep({ item: value, mode: 'publish_approved', enabledPlatforms: ['instagram'], accounts: { youtube: { status: 'connected' } } }).action, 'setup');
  const manual = nextStep({ item: value, mode: 'export_only', accounts: {} });
  assert.equal(manual.action, 'export');
  assert.match(manual.text, /YouTube/);
  assert.doesNotMatch(manual.text, /Instagram/);
  assert.equal(nextStep({ item: value, mode: 'export_only', reviewRequired: true }).action, 'edit', 'an old approval cannot skip current review requirements');
});
test('workflow does not complete review/publication from an old approval or private upload', () => {
  const value = item('approved', { approved_version_id: 'v1' });
  const context = { item: value, version: { id: 'v2' }, render: { status: 'succeeded' }, posts: [{ platform: 'youtube', state: 'uploaded_private', version_id: 'v2' }] };
  assert.equal(productionWorkflow(context).find(s => s.status === 'current').id, 'approve');
  const completed = productionWorkflow({ ...context, item: { ...value, approved_version_id: 'v2' }, posts: [{ platform: 'youtube', state: 'published', version_id: 'v2' }] });
  assert.equal(completed.find(s => s.status === 'current').id, 'learn');
  assert.equal(productionWorkflow({ ...context, recordingNeeded: 'your camera clip' }).find(s => s.status === 'current').id, 'record');
});
