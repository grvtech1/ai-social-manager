// A publish the app could not confirm must never read as "try again": the platform may already show the post. Both Posts
// pages (v1 and v2) say "Not confirmed: open your <platform> profile before you publish again", show the saved note as it
// is (never rewritten into the AI-job wording), and do not claim the platform "is not yet" live. A refusal saved before
// anything was sent is shown as it is too. Nothing here talks to a platform.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const A = await import('../public/v2/features/posts/posts.api.js');
const { listHtml } = await import('../public/v2/features/posts/list.view.js');
const { detailHtml } = await import('../public/v2/features/posts/detail.view.js');
const { plainServerText } = await import('../public/v2/features/settings/settings-a.plain.js');
const V1 = await import('../public/js/views/posts.js');

const IG_LINE = 'Not confirmed: open your Instagram profile before you publish again';
const FB_LINE = 'Not confirmed: open your Facebook profile before you publish again';
// A real shape of the saved note: long, with digits, "timeout" words (plainReason would turn it into "took too long").
const IG_NOTE = 'Instagram publishing failed: Network error calling graph.instagram.com: timeout Automatic retry is off. Check Instagram before resuming this post.';
const FB_NOTE = 'Facebook post failed: server error 500 Automatic retry is off. Wait, then press Publish to resume the saved progress.';
const HELD = 'Not sent to Instagram: 1 source(s) removed, 0 changed, 0 could not be checked since it was approved. It is already live elsewhere, so it stays as it is.';
const AI_WORDS = /AI service|could not finish|never posts twice/;
const T = '2026-11-24T10:00:00.000Z';

const row = (state, extra = {}) => ({
  id: 'p1', kind: 'news', template: 'newsroom', title: 'Gemini ab reply likhega', state, origin: 'manual', createdAt: T, updatedAt: T,
  cover: '/files/a/0.png', slides: 2, slideImages: ['/files/a/0.jpg', '/files/a/1.jpg'], igPostedAt: null, ytPostedAt: null, fbPostedAt: null, lastError: null,
  publishStatus: 'none', publishLive: [], publishMissing: [], publishUnconfirmed: [], publishNotes: {}, ...extra,
});
const SLIDES = [{ type: 'cover', badge: 'NEWS', hook: 'Gemini ab reply likhega', sub: 'Naya feature' }, { type: 'cta', headline: 'Follow karo', sub: 'Roz ek update' }];
const detail = (state, extra = {}) => ({
  ...row(state, extra), theme: null, spec: { kind: 'news', template: 'newsroom', slides: SLIDES, caption: 'Caption', hashtags: [] },
  slideFiles: SLIDES.map((s, i) => ({ n: i + 1, type: s.type, png: `/files/a/${i}.png`, jpg: `/files/a/${i}.jpg` })), slideText: SLIDES.map((s) => [s.hook ?? s.headline, s.sub]),
  renderIssues: [], caption: 'x', evidence: [], generation: { method: 'ai', model: 'm' }, igUrl: null, ytUrl: null, fbUrl: null, job: null, value: null, coverPhoto: false,
  igState: extra.igState ?? null, fbState: extra.fbState ?? null,
  instagram: { ready: true, missing: [], mode: 'live', via: 'quick' }, facebook: { ready: true, missing: [], connected: true, page: 'AI PopUp' },
});
const igUnknown = (state, extra = {}) => ({ lastError: IG_NOTE, publishStatus: 'none', publishMissing: ['instagram'], publishUnconfirmed: ['instagram'], publishNotes: { instagram: IG_NOTE }, igState: { pictures: 2, carousel: true, published: false }, ...extra });
const igUnknownFbLive = () => igUnknown('published', { publishStatus: 'partial', publishLive: ['facebook'], fbPostedAt: T });

for (const state of ['approved', 'publishing', 'published', 'review']) {
  test(`v2 post page, ${state}: an unconfirmed Instagram publish says to look first and shows the note as it is`, () => {
    const d = detail(state, state === 'published' ? igUnknownFbLive() : igUnknown(state));
    const m = A.buildDetail(d);
    assert.equal(m.status.line, `${IG_LINE}.`);
    assert.equal(m.status.sub, IG_NOTE);
    assert.equal(m.status.tag, state === 'published' ? 'partial' : 'unconfirmed');
    assert.equal(m.status.tone, 'fix');
    assert.equal(m.status.technical, null);
    const markup = String(detailHtml(m, { selected: 0 }));
    assert.ok(markup.includes(IG_LINE) && markup.includes(IG_NOTE));
    assert.doesNotMatch(markup, AI_WORDS);
    assert.doesNotMatch(markup, /is not yet/);
    assert.doesNotMatch(markup, /The request already reached|Instagram may already show/);
  });
}

test('v2 post page: Facebook sent but unconfirmed replaces the old "press Publish again" line under Where it goes', () => {
  const m = A.buildDetail(detail('approved', { lastError: FB_NOTE, publishMissing: ['facebook'], publishUnconfirmed: ['facebook'], publishNotes: { facebook: FB_NOTE }, fbState: { pictures: 2, sent: true, published: false } }));
  assert.equal(m.status.line, `${FB_LINE}.`);
  assert.equal(m.where.facebook.warning, FB_LINE);
  assert.equal(m.where.facebook.halfSent, false);
  const markup = String(detailHtml(m, { selected: 0 }));
  assert.ok(markup.includes(FB_NOTE));
  assert.doesNotMatch(markup, AI_WORDS);
  assert.doesNotMatch(markup, /The request already reached/);
});

test('v2: both platforms unconfirmed are named together; a not-confirmed one next to a not-sent one keeps both notes', () => {
  const both = A.buildDetail(detail('approved', { publishMissing: ['instagram', 'facebook'], publishUnconfirmed: ['instagram', 'facebook'], publishNotes: { instagram: IG_NOTE, facebook: FB_NOTE } }));
  assert.equal(both.status.line, 'Not confirmed: open your Instagram and Facebook profiles before you publish again.');
  assert.equal(both.status.sub, `${IG_NOTE} ${FB_NOTE}`);
  const mixed = A.buildDetail(detail('approved', { publishMissing: ['instagram', 'facebook'], publishUnconfirmed: ['facebook'], publishNotes: { instagram: HELD, facebook: FB_NOTE } }));
  assert.equal(mixed.status.sub, FB_NOTE);
  assert.equal(mixed.status.error, `The last attempt said: ${HELD}`);
});

test('v2 list: the card says Not confirmed (partly published when another platform is live), never "is not yet"', () => {
  const [partly, none] = A.buildList([row('published', igUnknownFbLive()), row('approved', { ...igUnknown('approved'), id: 'p2' })]).cards;
  assert.deepEqual([partly.tag, partly.line], ['partial', IG_LINE]);
  assert.deepEqual([none.tag, none.line, none.key], ['unconfirmed', IG_LINE, 'approved']);
  const markup = String(listHtml(A.buildList([row('published', igUnknownFbLive()), row('approved', { ...igUnknown('approved'), id: 'p2' })]), { strip: '' }));
  assert.match(markup, />Partly published</);
  assert.match(markup, />Not confirmed</);
  assert.doesNotMatch(markup, /is not yet/);
});

test('v2: a refusal saved before anything was sent is shown as it is, on an approved and on a partly published post', () => {
  const partial = A.buildDetail(detail('published', { lastError: HELD, publishStatus: 'partial', publishLive: ['facebook'], publishMissing: ['instagram'], publishNotes: { instagram: HELD }, fbPostedAt: T }));
  assert.equal(partial.status.line, 'Partly published: Facebook is live, Instagram is not yet.');
  assert.equal(partial.status.error, `The last attempt said: ${HELD}`);
  assert.equal(partial.status.technical, null);
  const token = 'Not sent to Instagram: Instagram access expired';
  const approved = A.buildDetail(detail('approved', { lastError: HELD, publishMissing: ['instagram'], publishNotes: { instagram: token } }));
  assert.equal(approved.status.error, `The last attempt said: ${token}`);
});

test('v1 post page: the same sentence and the note as it is, for a post that is only approved', () => {
  const d = { ...detail('approved', igUnknown('approved')), spec: null, evidence: [], slideFiles: [] };
  const markup = String(V1.detailView(d));
  assert.ok(markup.includes(IG_LINE) && markup.includes(IG_NOTE), 'shown although the state is not failed');
  assert.doesNotMatch(markup, /never posts twice|is not yet/);
  assert.deepEqual(V1.stateLabel(d), ['Not confirmed', 'warn']);
});

test('v1: partly published with an unconfirmed platform says "not confirmed"; the old "press Publish again" warnings go', () => {
  assert.deepEqual(V1.stateLabel(row('published', igUnknownFbLive())), ['Partly published: Facebook is live, Instagram is not confirmed', 'warn']);
  const fb = { ...detail('published', { publishStatus: 'partial', publishLive: ['instagram'], publishMissing: ['facebook'], publishUnconfirmed: ['facebook'], publishNotes: { facebook: FB_NOTE }, igPostedAt: T, fbState: { pictures: 2, sent: true, published: false } }), spec: null, slideFiles: [] };
  const markup = String(V1.detailView(fb));
  assert.ok(markup.includes(FB_LINE) && markup.includes(FB_NOTE));
  assert.doesNotMatch(markup, /Press Publish again|never posts twice/);
  const stopped = { ...detail('publishing', igUnknown('publishing')), spec: null, slideFiles: [] };
  assert.doesNotMatch(String(V1.detailView(stopped)), /Publishing stopped midway/);
});

test('v1: a refusal saved before sending is shown with the post, and a running job or a rejected post says nothing', () => {
  const token = 'Not sent to Instagram: Instagram access expired';
  const d = { ...detail('published', { publishStatus: 'partial', publishLive: ['facebook'], publishMissing: ['instagram'], publishNotes: { instagram: token }, fbPostedAt: T }), spec: null, slideFiles: [] };
  assert.ok(String(V1.detailView(d)).includes(`The last attempt said: ${token}`));
  const rejected = { ...detail('rejected', igUnknown('rejected')), spec: null, slideFiles: [] };
  assert.ok(!String(V1.detailView(rejected)).includes(IG_LINE));
});

test('the Meta code at the end of a refusal does not turn a readable sentence into a generic one', () => {
  const raw = 'Instagram carousel picture 1 failed: Invalid parameter (Meta code -2/2207001)';
  assert.deepEqual(A.plainReason(raw), { plain: 'Instagram carousel picture 1 failed: Invalid parameter', technical: raw });
  assert.deepEqual(plainServerText(raw), { plain: 'Instagram carousel picture 1 failed: Invalid parameter', technical: raw });
  assert.equal(A.plainReason('Invalid parameter (Meta code 506)').plain, 'Invalid parameter', 'a code is not read as a server error');
  assert.equal(plainServerText('Invalid parameter (Meta code 506)').plain, 'Invalid parameter');
  assert.deepEqual(A.plainReason('Short and clear'), { plain: 'Short and clear', technical: null });
});
