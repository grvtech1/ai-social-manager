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
  assert.match(route, /'catch-up': \(b\) => busy\(b, fix\(async \(\) => \(await import\('\.\/catch-up\.api\.js'\)\)\.catchUpPost\(st\.selected, b\.dataset\.post, b\.dataset\.key, b\)/);
});

// ---- W0.4 L7: a double click on "Post it now" asks the server once and shows no error ----

const { catchUpPost } = await import('../public/v2/features/videos/catch-up.api.js');

function fakeButton() {
  const attrs = new Map();
  return { attrs, setAttribute: (k, v) => attrs.set(k, String(v)), removeAttribute: (k) => attrs.delete(k), getAttribute: (k) => attrs.get(k) ?? null };
}
const gate = () => { let open; const wait = new Promise((r) => { open = r; }); return { wait, open }; };

test('while the request is in flight the button is off (aria-disabled and busy) and a second click sends nothing and shows no error', async () => {
  const btn = fakeButton();
  const door = gate();
  const sent = [];
  const send = async (method, path, body) => { sent.push({ method, path, body }); await door.wait; return { ok: true }; };
  const reloaded = [];
  const reload = async (id) => { reloaded.push(id); };
  const first = catchUpPost('c1', 'post_a', 'post_a@k', btn, { send, reload });
  assert.equal(btn.getAttribute('aria-disabled'), 'true');
  assert.equal(btn.getAttribute('aria-busy'), 'true');
  const second = await catchUpPost('c1', 'post_a', 'post_a@k', btn, { send, reload }); // the same offer, no error thrown
  assert.equal(second, null);
  door.open();
  await first;
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], { method: 'POST', path: '/api/posts/post_a/catch-up', body: { key: 'post_a@k' } });
  assert.deepEqual(reloaded, ['c1']);
  assert.equal(btn.getAttribute('aria-disabled'), 'true', 'it stays off until the page draws the new state');
});

test('a request that fails turns the button on again, so he can try once more', async () => {
  const btn = fakeButton();
  let n = 0;
  const send = async () => { n += 1; if (n === 1) throw new Error('offline'); return { ok: true }; };
  await assert.rejects(catchUpPost('c1', 'post_b', 'post_b@k', btn, { send, reload: async () => {} }), /offline/);
  assert.equal(btn.getAttribute('aria-disabled'), null);
  await catchUpPost('c1', 'post_b', 'post_b@k', btn, { send, reload: async () => {} });
  assert.equal(n, 2);
});

test('the click handler ignores a button that is off', () => {
  const route = fs.readFileSync(new URL('../public/v2/features/videos/videos.route.js', import.meta.url), 'utf8');
  assert.match(route, /btn\.getAttribute\('aria-disabled'\) !== 'true'/);
  assert.match(route, /catchUpPost\(st\.selected, b\.dataset\.post, b\.dataset\.key, b\)/);
});
