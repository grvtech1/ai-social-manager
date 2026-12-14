// W0.4 F3 (screen): the words and the button of a catch-up offer, the way the video page shows them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createDocument } from './v2-fake-dom.mjs';

globalThis.document = createDocument();
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { offerView, offerForPost } = await import('../public/v2/features/videos/catch-up.model.js');
const { destinationsFor } = await import('../public/v2/features/videos/publishing.model.js');

const TZ = 'Asia/Kolkata';
const offer = (patch = {}) => ({ key: 'post_a@2026-11-12T11:15:00.000Z', postId: 'post_a', platform: 'youtube', slotAt: '2026-11-12T11:15:00.000Z', missedAt: '2026-11-12T13:00:00.000Z', expiresAt: '2026-11-13T01:00:00.000Z', because: 'the laptop was asleep or off', ...patch });

const SAME_EVENING = Date.parse('2026-11-12T14:00:00.000Z'); // 7:30 PM on 12 Nov, his time
const NEXT_MORNING = Date.parse('2026-11-13T03:00:00.000Z'); // 8:30 AM on 13 Nov, his time

test('the offer names the planned time, not the time the app noticed the miss, and shows the day when it is not today', () => {
  const view = offerView(offer(), TZ, SAME_EVENING);
  assert.equal(view.text, 'Missed at 4:45 PM because the laptop was asleep or off. Post it now? (Offer ends at 13 Nov, 6:30 AM)');
  assert.equal(view.button, 'Post it now');
  assert.equal(view.postId, 'post_a');
  assert.equal(view.key, 'post_a@2026-11-12T11:15:00.000Z');
});

test('the next morning the planned time also shows its day, and the end of the offer is today', () => {
  const view = offerView(offer(), TZ, NEXT_MORNING);
  assert.equal(view.text, 'Missed at 12 Nov, 4:45 PM because the laptop was asleep or off. Post it now? (Offer ends at 6:30 AM)');
});

test('the day is his day: a planned time just after midnight in his zone is the next calendar day there', () => {
  const view = offerView(offer({ slotAt: '2026-11-12T19:00:00.000Z' }), TZ, Date.parse('2026-11-12T19:10:00.000Z'));
  assert.match(view.text, /^Missed at 12:30 AM because/); // 13 Nov 00:30 in Kolkata, and now is also 13 Nov there
});

test('an older offer without a planned time falls back to the miss time', () => {
  const view = offerView(offer({ slotAt: undefined }), TZ, SAME_EVENING);
  assert.match(view.text, /^Missed at 6:30 PM because/);
});

test('no offer, or one that cannot be read, shows nothing', () => {
  assert.equal(offerView(null, TZ), null);
  assert.equal(offerView(offer({ slotAt: 'nonsense', missedAt: 'nonsense' }), TZ), null);
  assert.equal(offerView(offer({ key: '' }), TZ), null);
});

test('the offer of one post is found by the post id', () => {
  const list = [offer(), offer({ postId: 'post_b', key: 'post_b@x' })];
  assert.equal(offerForPost(list, 'post_b').key, 'post_b@x');
  assert.equal(offerForPost(list, 'post_z'), null);
  assert.equal(offerForPost(undefined, 'post_a'), null);
});

test('the platform row of a missed post carries the offer, and the others do not', () => {
  const d = {
    item: { id: 'c1', current_version_id: 'v1' },
    version: { id: 'v1' }, render: { id: 'r1' },
    approvals: [{ id: 'a1', version_id: 'v1', render_id: 'r1', decision: 'approved', revoked_at: null }],
    posts: [{ id: 'post_a', platform: 'youtube', version_id: 'v1', approval_id: 'a1', state: 'missed', updated_at: '2026-11-12T11:15:00.000Z' },
      { id: 'post_b', platform: 'instagram', version_id: 'v1', approval_id: 'a1', state: 'scheduled', scheduled_at: '2026-11-13T11:15:00.000Z' }],
    catchUp: [offer()],
  };
  const rows = destinationsFor(d, { targets: ['youtube', 'instagram'] }, 'ready', { tz: TZ, enabledPlatforms: ['youtube', 'instagram'] });
  assert.match(rows.find((r) => r.platform === 'youtube').offer.text, /^Missed at (12 Nov, )?4:45 PM because/);
  assert.equal(rows.find((r) => r.platform === 'instagram').offer, null);
});

test('the video page draws a "Post it now" button for an offer, with no inline style', () => {
  const view = fs.readFileSync(new URL('../public/v2/features/videos/detail.view.js', import.meta.url), 'utf8');
  assert.match(view, /data-action="catch-up"/);
  assert.match(view, /data-post="\$\{p\.offer\.postId\}"/);
  assert.doesNotMatch(view.match(/data-action="catch-up"[^`]*/)[0], /style=/);
  const route = fs.readFileSync(new URL('../public/v2/features/videos/videos.route.js', import.meta.url), 'utf8');
  assert.match(route, /'catch-up': \(b\) => busy\(b, fix\(async \(\) => \(await import\('\.\/catch-up\.api\.js'\)\)\.catchUpPost\(st\.selected, b\.dataset\.post, b\.dataset\.key\)/);
});
