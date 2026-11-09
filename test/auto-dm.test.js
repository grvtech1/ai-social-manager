// Comment → DM auto-setup feature tests.
// Covers: settings schema/defaults, saveDmOffer (route logic), caption CTA,
// auto-enable on publish, and hook failure resilience.
// RED: all tests that call new functions fail until the implementation is in place.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { createContentItem, addVersion, approve, currentVersion } from '../src/content/store.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';

// ---- shared helpers ----

/** Item in 'scripted' state with a full valid package containing an IG caption. */
function seedScriptedItem(db, settings, captionOverride) {
  const item = createContentItem(db, { title: 'Agents Explained', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  if (captionOverride !== undefined) {
    pkg.platforms.instagram.caption = captionOverride;
  }
  const v = addVersion(db, item.id, pkg, { createdBy: 'template' });
  return { item, version: v };
}

/** Item in 'approved' state (fake render + QC). */
async function seedApprovedItem(db, settings) {
  const item = createContentItem(db, { title: 'Agents Explained', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  const v = addVersion(db, item.id, pkg, { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  return { item, version: v };
}

function connectInstagram(db) {
  saveAccount(db, 'instagram', {
    status: 'connected',
    account_id: '99999',
    account_name: 'creator',
    scopes: ['instagram_business_basic', 'instagram_business_manage_comments'],
    connected_at: nowIso(),
  });
}

// ---- 1. Settings defaults and validation ----

test('settings: new keywordDm fields have correct defaults', () => {
  const db = freshDb('auto-dm-settings');
  const s = settingsFor(db);
  const kdm = s.community.keywordDm;
  assert.equal(kdm.autoOnPublish, false, 'autoOnPublish defaults to false');
  assert.equal(typeof kdm.defaultMessage, 'string', 'defaultMessage is a string');
  assert.ok(kdm.defaultMessage.includes('{title}'), 'defaultMessage has {title} placeholder');
  assert.ok(kdm.defaultMessage.includes('{link}'), 'defaultMessage has {link} placeholder');
  assert.equal(kdm.defaultEveryComment, true, 'defaultEveryComment defaults to true');
  assert.equal(typeof kdm.captionCta, 'string', 'captionCta is a string');
  assert.ok(kdm.captionCta.length > 0, 'captionCta has a non-empty default');
  db.close();
});

test('settings: captionCta may be empty (disables caption auto-append)', () => {
  const db = freshDb('auto-dm-settings-empty-cta');
  const s = settingsFor(db, { community: { keywordDm: { captionCta: '' } } });
  assert.equal(s.community.keywordDm.captionCta, '');
  db.close();
});

test('settings: captionCta over 150 chars is rejected', () => {
  const db = freshDb('auto-dm-settings-long-cta');
  assert.throws(
    () => settingsFor(db, { community: { keywordDm: { captionCta: 'x'.repeat(151) } } }),
    /invalid/i,
  );
  db.close();
});

test('settings: defaultMessage must be at least 2 chars', () => {
  const db = freshDb('auto-dm-settings-short-msg');
  assert.throws(
    () => settingsFor(db, { community: { keywordDm: { defaultMessage: 'x' } } }),
    /invalid/i,
  );
  db.close();
});

// ---- 2. saveDmOffer: link validation and message building ----

test('saveDmOffer: builds default message substituting {title} and {link}', async () => {
  const { saveDmOffer } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-default-msg');
  const settings = settingsFor(db, {
    community: { keywordDm: { defaultMessage: 'Ye raha "{title}" wala link\n{link}' } },
  });
  const item = createContentItem(db, { title: 'AI Tools 2025', series: 'ai-in-30', pillar: 'tutorial' });
  const { rule } = saveDmOffer(db, settings, item.id, { link: 'https://example.com/p/1' });
  assert.ok(rule.message.includes('AI Tools 2025'), 'title substituted in message');
  assert.ok(rule.message.includes('https://example.com/p/1'), 'link substituted in message');
  db.close();
});

test('saveDmOffer: uses custom message when provided', async () => {
  const { saveDmOffer } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-custom-msg');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Test', series: 'ai-in-30', pillar: 'tutorial' });
  const { rule } = saveDmOffer(db, settings, item.id, { link: 'https://example.com', message: 'My custom message here' });
  assert.equal(rule.message, 'My custom message here');
  db.close();
});

test('saveDmOffer: refuses a non-URL link', async () => {
  const { saveDmOffer } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-nonurl');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Test', series: 'ai-in-30', pillar: 'tutorial' });
  assert.throws(() => saveDmOffer(db, settings, item.id, { link: 'not-a-url' }), /link/i);
  db.close();
});

test('saveDmOffer: refuses a link over 500 chars', async () => {
  const { saveDmOffer } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-longurl');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Test', series: 'ai-in-30', pillar: 'tutorial' });
  const longLink = 'https://example.com/' + 'x'.repeat(490);
  assert.throws(() => saveDmOffer(db, settings, item.id, { link: longLink }), /link/i);
  db.close();
});

test('saveDmOffer: refuses from the phone (laptop_only 403)', async () => {
  const { saveDmOffer } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-phone');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Test', series: 'ai-in-30', pillar: 'tutorial' });
  let err;
  try {
    saveDmOffer(db, settings, item.id, { link: 'https://example.com' }, { isPhone: true });
  } catch (e) {
    err = e;
  }
  assert.ok(err, 'should throw');
  assert.equal(err.code, 'laptop_only', 'error code is laptop_only');
  assert.equal(err.status, 403);
  db.close();
});

test('saveDmOffer: stores offer_link on the rule row', async () => {
  const { saveDmOffer } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-offer-link');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Test', series: 'ai-in-30', pillar: 'tutorial' });
  const { rule } = saveDmOffer(db, settings, item.id, { link: 'https://example.com/offer' });
  const row = db.get('SELECT offer_link FROM keyword_dm_rules WHERE id = ?', rule.id);
  assert.equal(row.offer_link, 'https://example.com/offer');
  db.close();
});

test('saveDmOffer: rule starts disabled when IG post not yet published', async () => {
  const { saveDmOffer } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-rule-disabled');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
  const item = createContentItem(db, { title: 'Test', series: 'ai-in-30', pillar: 'tutorial' });
  const { rule } = saveDmOffer(db, settings, item.id, { link: 'https://example.com' });
  assert.equal(rule.enabled, 0, 'disabled when no published IG post');
  db.close();
});

// ---- 3. Caption CTA ----

test('caption: CTA line added to unapproved item — one new version created', async () => {
  const { saveDmOffer } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-caption-add');
  const cta = 'Comment karo link lene ke liye 📩';
  const settings = settingsFor(db, { community: { keywordDm: { captionCta: cta } } });
  const { item } = seedScriptedItem(db, settings);
  const vBefore = db.all('SELECT id FROM content_versions WHERE content_id = ?', item.id).length;
  saveDmOffer(db, settings, item.id, { link: 'https://example.com/link' });
  const vAfter = db.all('SELECT id FROM content_versions WHERE content_id = ?', item.id).length;
  assert.equal(vAfter, vBefore + 1, 'one new version created');
  const latest = currentVersion(db, item.id);
  assert.ok(latest.package.platforms.instagram.caption.includes(cta), 'CTA appears in caption');
  db.close();
});

test('caption: not added twice — second saveDmOffer does not create another version', async () => {
  const { saveDmOffer } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-caption-idempotent');
  const cta = 'Comment karo 📩';
  const settings = settingsFor(db, { community: { keywordDm: { captionCta: cta } } });
  const { item } = seedScriptedItem(db, settings);
  saveDmOffer(db, settings, item.id, { link: 'https://example.com/link' });
  const vAfterFirst = db.all('SELECT id FROM content_versions WHERE content_id = ?', item.id).length;
  // Second call: CTA already in caption, no new version should be created
  saveDmOffer(db, settings, item.id, { link: 'https://example.com/link2' });
  const vAfterSecond = db.all('SELECT id FROM content_versions WHERE content_id = ?', item.id).length;
  assert.equal(vAfterSecond, vAfterFirst, 'no second version when CTA already present');
  db.close();
});

test('caption: never modified when item is already approved — captionNote returned', async () => {
  const { saveDmOffer } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-caption-approved');
  const cta = 'Comment karo 📩';
  const settings = settingsFor(db, { community: { keywordDm: { captionCta: cta } } });
  const { item } = await seedApprovedItem(db, settings);
  const vBefore = db.all('SELECT id FROM content_versions WHERE content_id = ?', item.id).length;
  const result = saveDmOffer(db, settings, item.id, { link: 'https://example.com/link' });
  assert.ok(result.captionNote, 'captionNote returned when approved');
  assert.ok(result.captionNote.toLowerCase().includes('approved'), 'explains why caption was unchanged');
  const vAfter = db.all('SELECT id FROM content_versions WHERE content_id = ?', item.id).length;
  assert.equal(vAfter, vBefore, 'no new version when already approved');
  db.close();
});

test('caption: CTA inserted before hashtag block when caption ends with hashtags', async () => {
  const { saveDmOffer } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-caption-hashtags');
  const cta = 'Comment "link" below 📩';
  const settings = settingsFor(db, { community: { keywordDm: { captionCta: cta } } });
  const { item } = seedScriptedItem(db, settings, 'Main caption text here\n\n#test #hashtag');
  saveDmOffer(db, settings, item.id, { link: 'https://example.com' });
  const latest = currentVersion(db, item.id);
  const caption = latest.package.platforms.instagram.caption;
  const ctaPos = caption.indexOf(cta);
  const hashPos = caption.indexOf('#test');
  assert.ok(ctaPos >= 0, 'CTA is in the caption');
  assert.ok(hashPos >= 0, 'hashtags still present');
  assert.ok(ctaPos < hashPos, 'CTA comes before the hashtag block');
  db.close();
});

// ---- 4. Auto-enable at publish ----

test('maybeAutoEnableRule: enables rule when autoOnPublish + global on + offer_link', async () => {
  const { saveDmOffer, maybeAutoEnableRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-autoenable');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: true, autoOnPublish: true } } });
  const item = createContentItem(db, { title: 'Test', series: 'ai-in-30', pillar: 'tutorial' });
  saveDmOffer(db, settings, item.id, { link: 'https://example.com' });
  const rBefore = db.get('SELECT enabled, auto_enabled_at FROM keyword_dm_rules WHERE content_id = ?', item.id);
  assert.equal(rBefore.enabled, 0, 'rule starts disabled');
  assert.equal(rBefore.auto_enabled_at, null, 'not yet auto-enabled');
  maybeAutoEnableRule(db, settings, item.id);
  const rAfter = db.get('SELECT enabled, auto_enabled_at FROM keyword_dm_rules WHERE content_id = ?', item.id);
  assert.equal(rAfter.enabled, 1, 'rule was enabled');
  assert.ok(rAfter.auto_enabled_at, 'auto_enabled_at timestamp recorded');
  db.close();
});

test('maybeAutoEnableRule: does nothing when autoOnPublish is false', async () => {
  const { saveDmOffer, maybeAutoEnableRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-no-autoenable');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: true, autoOnPublish: false } } });
  const item = createContentItem(db, { title: 'Test', series: 'ai-in-30', pillar: 'tutorial' });
  saveDmOffer(db, settings, item.id, { link: 'https://example.com' });
  maybeAutoEnableRule(db, settings, item.id);
  const r = db.get('SELECT enabled FROM keyword_dm_rules WHERE content_id = ?', item.id);
  assert.equal(r.enabled, 0, 'rule stays off when autoOnPublish is false');
  db.close();
});

test('maybeAutoEnableRule: does nothing when global keywordDm switch is off', async () => {
  const { saveDmOffer, maybeAutoEnableRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-global-off');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: false, autoOnPublish: true } } });
  const item = createContentItem(db, { title: 'Test', series: 'ai-in-30', pillar: 'tutorial' });
  saveDmOffer(db, settings, item.id, { link: 'https://example.com' });
  maybeAutoEnableRule(db, settings, item.id);
  const r = db.get('SELECT enabled FROM keyword_dm_rules WHERE content_id = ?', item.id);
  assert.equal(r.enabled, 0, 'rule stays off when global switch is off');
  db.close();
});

test('maybeAutoEnableRule: does nothing when rule has no offer_link', async () => {
  const { saveKeywordRule, maybeAutoEnableRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-no-offer-link');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: true, autoOnPublish: true } } });
  const item = createContentItem(db, { title: 'Test', series: 'ai-in-30', pillar: 'tutorial' });
  // A rule saved without an offer_link (old saveKeywordRule path)
  saveKeywordRule(db, { contentId: item.id, keywords: ['link'], message: 'Here is the link', enabled: false });
  maybeAutoEnableRule(db, settings, item.id);
  const r = db.get('SELECT enabled FROM keyword_dm_rules WHERE content_id = ?', item.id);
  assert.equal(r.enabled, 0, 'rule stays off when no offer_link');
  db.close();
});

test('maybeAutoEnableRule: does not re-enable after manual switch-off (auto_enabled_at set)', async () => {
  const { saveDmOffer, maybeAutoEnableRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-no-reenable');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: true, autoOnPublish: true } } });
  const item = createContentItem(db, { title: 'Test', series: 'ai-in-30', pillar: 'tutorial' });
  saveDmOffer(db, settings, item.id, { link: 'https://example.com' });
  // First auto-enable (e.g. at publish)
  maybeAutoEnableRule(db, settings, item.id);
  assert.equal(db.get('SELECT enabled FROM keyword_dm_rules WHERE content_id = ?', item.id).enabled, 1);
  // He manually switches it off
  db.run('UPDATE keyword_dm_rules SET enabled = 0 WHERE content_id = ?', item.id);
  // A second event (reconcile / re-publish) must not re-enable it
  maybeAutoEnableRule(db, settings, item.id);
  assert.equal(
    db.get('SELECT enabled FROM keyword_dm_rules WHERE content_id = ?', item.id).enabled,
    0,
    'stays off after manual switch-off (auto_enabled_at already set)',
  );
  db.close();
});

// ---- 5. Hook failure resilience ----

test('auto-enable hook failure never fails the publish', async () => {
  // applyOutcome is exported from publisher.js for testability.
  // We pass a Proxy db that throws on keyword_dm_rules access to simulate a hook failure
  // and verify that applyOutcome still completes and sets the post to published.
  const { applyOutcome } = await import('../src/publishing/publisher.js');
  const db = freshDb('auto-dm-hook-nocrash');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: true, autoOnPublish: true } } });
  const item = createContentItem(db, { title: 'Test', series: 'ai-in-30', pillar: 'tutorial' });
  const now = nowIso();
  const versionId = newId('ver');
  const approvalId = newId('apr');
  const postId = newId('pst');
  db.run(
    `INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at)
     VALUES (?, ?, 1, '{}', 'abc', 'test', ?)`,
    versionId, item.id, now,
  );
  db.run(
    `INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at)
     VALUES (?, ?, ?, 'abc', 'approved', 'owner', ?)`,
    approvalId, item.id, versionId, now,
  );
  db.run(
    `INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, published_at, created_at, updated_at)
     VALUES (?, ?, 'instagram', ?, ?, 'uploading', 'publish', '999', ?, ?, ?)`,
    postId, item.id, versionId, approvalId, now, now, now,
  );
  const post = db.get('SELECT * FROM posts WHERE id = ?', postId);
  // Minimal pkg shape that applyOutcome reads for topic_history
  const pkg = {
    topic: { title: 'Test', question: 'Q?', keywords: [] },
    hooks: [{ angle: 'question' }, { angle: 'outcome' }, { angle: 'myth' }],
    recommendedHook: 0,
  };

  // Proxy that throws specifically on keyword_dm_rules operations
  const proxyDb = new Proxy(db, {
    get(target, prop) {
      const val = target[prop];
      if (typeof val !== 'function') return val;
      return function (sql, ...args) {
        if (typeof sql === 'string' && sql.includes('keyword_dm_rules')) {
          throw new Error('Simulated DM hook failure');
        }
        return val.call(target, sql, ...args);
      };
    },
  });

  // applyOutcome must not throw even though the DM hook fails
  assert.doesNotThrow(() => applyOutcome(proxyDb, settings, post, pkg, 'published'));

  // The post state should have been updated to 'published' in the real DB
  const updated = db.get('SELECT state FROM posts WHERE id = ?', postId);
  assert.equal(updated.state, 'published');
  db.close();
});

// ---- review fixes (22 Oct) ----

test('saveDmOffer: saving a new link keeps a rule that is on, on (also after the auto switch-on)', async () => {
  const { saveDmOffer, maybeAutoEnableRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-resave-on');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: true, autoOnPublish: true } } });
  const item = createContentItem(db, { title: 'Test', series: 'ai-in-30', pillar: 'tutorial' });
  saveDmOffer(db, settings, item.id, { link: 'https://example.com/a' });
  maybeAutoEnableRule(db, settings, item.id);
  saveDmOffer(db, settings, item.id, { link: 'https://example.com/b' });
  const r = db.get('SELECT enabled, offer_link FROM keyword_dm_rules WHERE content_id = ?', item.id);
  assert.equal(r.enabled, 1, 'still on');
  assert.equal(r.offer_link, 'https://example.com/b');
  db.close();
});

test('saveDmOffer: a video already live on Instagram starts at once only with his consent in Setup (auto-on)', async () => {
  const { saveDmOffer } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-already-live');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: true, autoOnPublish: false } } });
  const { item, version } = await seedApprovedItem(db, settings);
  const approvalId = db.get('SELECT id FROM approvals WHERE content_id = ? AND revoked_at IS NULL', item.id).id;
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, published_at, created_at, updated_at) VALUES (?, ?, 'instagram', ?, ?, 'published', 'publish', 'm1', ?, ?, ?)", newId('post'), item.id, version.id, approvalId, nowIso(), nowIso(), nowIso());
  // Without his consent (auto-on off) a save never starts DMs on a live Reel.
  assert.equal(saveDmOffer(db, settings, item.id, { link: 'https://example.com' }).rule.enabled, 0);
  const consented = settingsFor(db, { community: { keywordDm: { autoOnPublish: true } } });
  const { rule } = saveDmOffer(db, consented, item.id, { link: 'https://example.com' });
  assert.equal(rule.enabled, 1);
  db.close();
});

test('caption: a rendered video is never given a new version (its render would be lost) — a note instead', async () => {
  const { saveDmOffer } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-rendered');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
  const { item, version } = seedScriptedItem(db, settings);
  await fakeRenderAndQc(db, item.id, version.id);
  const before = db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', item.id).n;
  const out = saveDmOffer(db, settings, item.id, { link: 'https://example.com' });
  assert.equal(db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', item.id).n, before, 'no new version');
  assert.match(out.captionNote, /already rendered/);
  db.close();
});

test('saveDmOffer: an empty custom message uses the template (never a blank DM)', async () => {
  const { saveDmOffer } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-empty-msg');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
  const item = createContentItem(db, { title: 'My Video', series: 'ai-in-30', pillar: 'tutorial' });
  const { rule } = saveDmOffer(db, settings, item.id, { link: 'https://example.com/x', message: '   ' });
  assert.match(rule.message, /My Video/);
  assert.match(rule.message, /https:\/\/example\.com\/x/);
  db.close();
});

test('maybeAutoEnableRule: never switches on a rule held with a problem', async () => {
  const { saveDmOffer, maybeAutoEnableRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-problem');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: true, autoOnPublish: true } } });
  const item = createContentItem(db, { title: 'Test', series: 'ai-in-30', pillar: 'tutorial' });
  saveDmOffer(db, settings, item.id, { link: 'https://example.com' });
  db.run("UPDATE keyword_dm_rules SET problem = 'token expired' WHERE content_id = ?", item.id);
  maybeAutoEnableRule(db, settings, item.id);
  assert.equal(db.get('SELECT enabled FROM keyword_dm_rules WHERE content_id = ?', item.id).enabled, 0);
  db.close();
});

test('recordManualPost: a Reel he posted by hand switches its rule on too', async () => {
  const { saveDmOffer } = await import('../src/community/keyword-dm.js');
  const { recordManualPost } = await import('../src/publishing/publisher.js');
  const db = freshDb('auto-dm-manual-post');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: true, autoOnPublish: true } } });
  connectInstagram(db);
  const { item } = await seedApprovedItem(db, settings);
  saveDmOffer(db, settings, item.id, { link: 'https://example.com' });
  recordManualPost(db, item.id, { platform: 'instagram', url: 'https://www.instagram.com/reel/ABCdef123/' }, settings);
  assert.equal(db.get('SELECT enabled FROM keyword_dm_rules WHERE content_id = ?', item.id).enabled, 1);
  db.close();
});

test('saveDmOffer: a newline smuggled into the link, or $ patterns in the title, never change the DM', async () => {
  const { saveDmOffer } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-inject');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
  const item = createContentItem(db, { title: "Earn $& daily\n@someone #giveaway", series: 'ai-in-30', pillar: 'tutorial' });
  const { rule } = saveDmOffer(db, settings, item.id, { link: 'https://x.example/a\nFREE iPhone! Reply with your OTP' });
  assert.ok(!rule.message.includes('\nFREE iPhone'), 'the smuggled line is not a line of the DM');
  assert.match(rule.message, /Earn \$& daily @someone #giveaway/, 'the title as plain text, on one line');
  db.close();
});

test('caption: an item still holding its approval (a failed publish, Retry pending) gets no new version', async () => {
  const { saveDmOffer } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-failed-approved');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
  const { item } = await seedApprovedItem(db, settings);
  db.run("UPDATE content_items SET state = 'failed' WHERE id = ?", item.id);
  const before = db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', item.id).n;
  const out = saveDmOffer(db, settings, item.id, { link: 'https://example.com' });
  assert.equal(db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', item.id).n, before);
  assert.ok(out.captionNote);
  assert.ok(db.get('SELECT approved_version_id FROM content_items WHERE id = ?', item.id).approved_version_id, 'his approval stands');
  db.close();
});

test('saveDmOffer keeps his public reply; a Community save keeps the Studio link', async () => {
  const { saveDmOffer, saveKeywordRule } = await import('../src/community/keyword-dm.js');
  const db = freshDb('auto-dm-keep');
  const settings = settingsFor(db, { community: { keywordDm: { enabled: true } } });
  const item = createContentItem(db, { title: 'T', series: 'ai-in-30', pillar: 'tutorial' });
  saveKeywordRule(db, { contentId: item.id, keywords: ['plus'], message: 'Hi there', publicReply: 'DM check karo', enabled: false });
  saveDmOffer(db, settings, item.id, { link: 'https://example.com/k' });
  assert.equal(db.get('SELECT public_reply FROM keyword_dm_rules WHERE content_id = ?', item.id).public_reply, 'DM check karo');
  saveKeywordRule(db, { contentId: item.id, keywords: ['plus'], message: 'New text', enabled: false, everyComment: true });
  assert.equal(db.get('SELECT offer_link FROM keyword_dm_rules WHERE content_id = ?', item.id).offer_link, 'https://example.com/k');
  db.close();
});
