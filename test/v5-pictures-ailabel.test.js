// The "AI info" tick of a picture post: which posts have it, locked once Instagram has the post, one request per press, the app read again. No DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { aiLabelView, createAiLabel, hasAiLabel } from '../public/v5/features/pictures/ailabel.js';
import { moreApi } from '../public/v5/features/pictures/more.api.js';
import { MORE } from '../public/v5/strings/en.pictures-more.js';

const A = MORE.ai;
const post = (extra = {}) => ({ aiLabel: false, spec: { slides: [] }, state: 'review', ...extra });

test('a carousel in review or approved has the tick; a single, a post being written and a rejected one have none', () => {
  assert.equal(hasAiLabel(post()), true);
  for (const odd of [post({ spec: null }), post({ spec: { format: 'single' } }), post({ state: 'rejected' }), post({ aiLabel: undefined })]) assert.equal(aiLabelView(odd), '');
  assert.match(String(aiLabelView(post({ aiLabel: true }))), / checked/);
});

test('once Instagram has the post, or is taking it, the tick is locked and says why', () => {
  for (const sent of [{ igPostedAt: '2026-01-01', state: 'published' }, { igState: { carousel: true }, state: 'approved' }, { state: 'publishing' }]) {
    const view = String(aiLabelView(post(sent)));
    assert.match(view, /disabled/);
    assert.ok(view.includes(A.locked));
  }
});

test('one press, one request with his choice, then the app is read; a refusal is said', async () => {
  const seen = [];
  const flow = createAiLabel({ calls: moreApi(async (m, p, body) => { seen.push([m, p, body]); }, 'ip_a'), reload: async () => { seen.push(['read']); } });
  await Promise.all([flow.tick(true), flow.tick(false)]);
  assert.deepEqual(seen, [['PUT', '/api/image-posts/ip_a/ai-label', { on: true }], ['read']]);
  assert.equal(flow.state().say, A.saved);
  const refused = createAiLabel({ calls: { aiLabel: async () => { throw Object.assign(new Error('Instagram has it'), { status: 409 }); } }, reload: async () => {} });
  await refused.tick(true);
  assert.match(refused.state().say, /Instagram has it/);
});
