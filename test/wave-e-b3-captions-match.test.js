// Wave E – Feature 5 (B3 verification): does captions.match being manual ALWAYS block phone approval?
// The audit doc (review 135, B3) claims "captions.match always manual → phone approve blocked".
// This test verifies the real mechanism. Change nothing: report the finding only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewCaption } from '../src/notify/messages.js';

// Minimal content detail object for reviewCaption (enough for the phoneApprovable logic).
function makeDetail(checks, durationS = 45) {
  return {
    item: { id: 'cnt_test', title: 'Test Video', state: 'review_required', sample: false },
    version: { id: 'v_1', version_no: 2, package: { topic: { series: 'test' }, hooks: { main: { text: 'Hook text here' } }, recommendedHook: 'main', platforms: { youtube: { title: 'Test Video' } } } },
    render: { video_path: '/tmp/fake.mp4', duration_s: durationS, cover_path: '/tmp/cover.png' },
    qc: { result: 'warn', checks },
  };
}

// ── B3 claim: captions.match manual ALWAYS blocks phone approval ──────────────

test('B3 DISPROVED: captions.match manual alone (≤4 items) does NOT block phone approval', () => {
  // Only 1 manual item: captions.match. Total needs = 1, which is ≤ MAX_PHONE_ITEMS (4).
  // captions.match is NOT in NEEDS_PC — so phoneApprovable should be true.
  const { phoneApprovable } = reviewCaption(makeDetail([
    { id: 'captions.match', status: 'manual', label: 'Captions', detail: 'Caption timing estimated' },
  ]));
  assert.equal(
    phoneApprovable, true,
    'captions.match alone must NOT block phone approval — it is not in NEEDS_PC and count ≤ 4',
  );
});

test('B3 real mechanism: phone approval is blocked when total warn/manual items exceed 4', () => {
  // 5 items makes it phoneApprovable = false (even without any NEEDS_PC item).
  const fiveItems = [
    { id: 'captions.match', status: 'manual', label: 'Captions', detail: 'Estimated' },
    { id: 'disclosure.ai', status: 'manual', label: 'AI disclosure', detail: 'Add disclosure' },
    { id: 'presenter.review', status: 'manual', label: 'Presenter review', detail: '' },
    { id: 'hook.formula', status: 'warn', label: 'Hook formula', detail: 'Missing loop' },
    { id: 'content.original_value', status: 'warn', label: 'Original value', detail: '' },
  ];
  const { phoneApprovable } = reviewCaption(makeDetail(fiveItems));
  assert.equal(
    phoneApprovable, false,
    '5 items total (even none in NEEDS_PC) blocks phone approval — count > MAX_PHONE_ITEMS',
  );
});

test('B3 real mechanism: NEEDS_PC items block phone even with ≤4 items total', () => {
  // sources.verified is in NEEDS_PC — 1 such item blocks phone even with count = 1.
  const { phoneApprovable } = reviewCaption(makeDetail([
    { id: 'sources.verified', status: 'manual', label: 'Sources', detail: 'Verify sources' },
  ]));
  assert.equal(phoneApprovable, false, 'a NEEDS_PC check blocks phone regardless of count');
});

test('B3 real mechanism: captions.match + 3 other non-NEEDS_PC items = 4 total → phoneApprovable', () => {
  // A real Hinglish camera video with 4 items including captions.match: still phone-approvable.
  const { phoneApprovable } = reviewCaption(makeDetail([
    { id: 'captions.match', status: 'manual', label: 'Captions', detail: 'Estimated timing' },
    { id: 'disclosure.ai', status: 'manual', label: 'AI disclosure', detail: '' },
    { id: 'hook.formula', status: 'warn', label: 'Hook formula', detail: '' },
    { id: 'content.original_value', status: 'warn', label: 'Original value', detail: '' },
  ]));
  assert.equal(
    phoneApprovable, true,
    '4 items (none in NEEDS_PC) is still phone-approvable — the count limit is > 4, not ≥ 4',
  );
});

// ── Summary: the real reason Hinglish camera videos cannot be phone-approved ──

test('B3 typical Hinglish camera video: 6 items → phoneApprovable false (count exceeds 4)', () => {
  // Typical camera/Hinglish video: captions.match + 5 other items.
  // This is why most camera videos end up NOT being phone-approvable — it is the total count,
  // not captions.match itself. The claim in B3 is FALSE.
  const { phoneApprovable } = reviewCaption(makeDetail([
    { id: 'captions.match', status: 'manual', label: 'Captions', detail: 'Estimated timing' },
    { id: 'disclosure.ai', status: 'manual', label: 'AI disclosure', detail: '' },
    { id: 'presenter.review', status: 'manual', label: 'Presenter review', detail: '' },
    { id: 'hook.formula', status: 'warn', label: 'Hook formula', detail: '' },
    { id: 'hook.rehook', status: 'warn', label: 'Rehook', detail: '' },
    { id: 'content.original_value', status: 'warn', label: 'Original value', detail: '' },
  ]));
  assert.equal(
    phoneApprovable, false,
    'typical Hinglish camera video: 6 items → not phone-approvable (count, not captions.match)',
  );
});
