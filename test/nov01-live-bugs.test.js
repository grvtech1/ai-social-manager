// nov01-live-bugs.test.js — TDD for three live bugs: voxcpm2 route, evidence relevance, pre-render fact guard.
// Each test is RED until the matching fix is applied; each comment names the expected behaviour.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

import { freshDb, settingsFor, defaultSettings } from './helpers.js';
import { paths } from '../src/config.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { newId, nowIso } from '../src/core/util.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ─── Bug 1: VoxCPM2 has no branch in synthesiseScenes ─────────────────────────
//
// Current bug: when pkg.voice.engine === 'voxcpm2', synthesiseScenes falls through
// all provider branches and throws "Uploaded narration is handled separately".
// Expected: delegate to the IndicF5 path (same Kaggle asset format).
//   – No voice_narration asset → clear "voice not ready" error, not the upload message.
//   – Unknown provider → error must name the provider.

test('Bug 1a — voxcpm2 route: missing narration gives a clear voice-not-ready error', async () => {
  const db = freshDb('tts-voxcpm2');
  const settings = settingsFor(db);
  const contentId = newId('cnt');
  const pkg = {
    voice: { engine: 'voxcpm2' },
    presenter: null,
  };
  const scenes = [
    { id: 's1', narration: 'Welcome to the show.', broll: null, claims: [], captions: null },
  ];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-test-'));
  try {
    const { synthesiseScenes } = await import('../src/media/tts.js');
    // RED: currently throws "Uploaded narration is handled separately".
    // GREEN: delegates to synthesiseIndicF5, which throws "No IndicF5 narration for this version yet".
    await assert.rejects(
      synthesiseScenes({ scenes, dir, settings, db, secrets: {}, jobId: null, contentId, pkg }),
      (err) => {
        assert.ok(
          !err.message.includes('Uploaded narration is handled separately'),
          `voxcpm2 must not say "Uploaded narration is handled separately"; got: "${err.message}"`,
        );
        assert.match(
          err.message,
          /narration|voice|kaggle/i,
          `Error must describe the voice-not-ready condition; got: "${err.message}"`,
        );
        return true;
      },
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Bug 1b — voxcpm2 on isRange must be blocked by CLOUD_TTS_PROVIDERS guard', async () => {
  const db = freshDb('tts-voxcpm2-range');
  const settings = settingsFor(db);
  const contentId = newId('cnt');
  const pkg = { voice: { engine: 'voxcpm2' }, presenter: null };
  const scenes = [{ id: 's1', narration: 'Test.', broll: null, claims: [], captions: null }];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-range-'));
  try {
    const { synthesiseScenes } = await import('../src/media/tts.js');
    // RED: currently voxcpm2 is not in CLOUD_TTS_PROVIDERS so the range guard is skipped entirely
    // and falls to the generic else-throw; the error says nothing about range renders.
    // GREEN: voxcpm2 added to CLOUD_TTS_PROVIDERS → the guard throws the clear range-preview message.
    await assert.rejects(
      synthesiseScenes({ scenes, dir, settings, db, secrets: {}, jobId: null, contentId, pkg, isRange: true }),
      (err) => {
        assert.match(
          err.message,
          /range.*preview|full.*render|paid.*tts|kaggle/i,
          `isRange + voxcpm2 must say "range preview" or similar; got: "${err.message}"`,
        );
        return true;
      },
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Bug 1c — unknown voice provider names the provider in the error', async () => {
  const db = freshDb('tts-unknown');
  const settings = settingsFor(db);
  const contentId = newId('cnt');
  const pkg = { voice: { engine: 'mystery_engine_xyz' }, presenter: null };
  const scenes = [{ id: 's1', narration: 'Test.', broll: null, claims: [], captions: null }];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-unk-'));
  try {
    const { synthesiseScenes } = await import('../src/media/tts.js');
    // RED: current else-throw says "Uploaded narration is handled separately" — no provider name.
    // GREEN: else-throw says "Unknown voice provider: mystery_engine_xyz" or similar.
    await assert.rejects(
      synthesiseScenes({ scenes, dir, settings, db, secrets: {}, jobId: null, contentId, pkg }),
      (err) => {
        assert.match(
          err.message,
          /mystery_engine_xyz|unknown.*provider|provider.*unknown/i,
          `Error must name the unknown provider; got: "${err.message}"`,
        );
        return true;
      },
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── Bug 1 chain: full-AI pipeline must stop after a failed voice run ──────────
//
// Root cause: fullAiNext(step='voice_done') always queues content.storyboard even
// when the voice run failed. The chain then tries to render with no voice → confusing
// error ("The AI provider … quota is spent") instead of a clear voice-failure message.
//
// Expected:
//   (a) fullAiNext must return { queued: null } and update state_reason when voice_run.status='failed'.
//   (b) renderContent must throw "The voice was not made: <reason>" before any media work.
//   (c) voxcpm2 errors from synthesiseIndicF5 must say "VoxCPM2" not "IndicF5".

test('Bug 1-chain-a — fullAiNext does not queue storyboard when voice run failed', async () => {
  const db = freshDb('fullai-voice-failed');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Voice failed test', series: 'ai-in-30', pillar: 'tutorial' });
  const basePkg = packageFromIdea(getIdea('agents-explained'), settings);
  const { id: versionId } = addVersion(db, item.id, { ...basePkg, voice: { engine: 'voxcpm2' } }, { createdBy: 'test' });

  // Insert a failed voice_run row directly — mirrors what voice-runs.js does on failure.
  const runId = newId('vr');
  const reason = 'The AI provider (generativelanguage.googleapis.com) free daily quota is spent for today';
  db.run(
    `INSERT INTO voice_runs (id, content_id, version_id, status, error, created_at, updated_at)
     VALUES (?, ?, ?, 'failed', ?, ?, ?)`,
    runId, item.id, versionId, reason, nowIso(), nowIso(),
  );

  const { fullAiNext } = await import('../src/content/full-ai.js');

  // RED: currently fullAiNext always queues content.storyboard, ignoring voice_run.status.
  // GREEN: with failed voice_run, it returns { queued: null, error: reason } and writes state_reason.
  const result = await fullAiNext({ db, secrets: {}, settings, contentId: item.id, step: 'voice_done' });

  assert.equal(result.queued, null,
    `fullAiNext must NOT queue storyboard when voice run failed; got queued="${result.queued}"`);
  assert.ok(result.error, 'fullAiNext must return an error field explaining the failure');
  assert.match(result.error, /quota|failed|voice/i,
    `error field should describe the failure; got: "${result.error}"`);

  // Also verify no content.storyboard job was inserted (db.get returns null when no row found).
  const storyboardJob = db.get("SELECT id FROM jobs WHERE type = 'content.storyboard' AND json_extract(payload_json, '$.contentId') = ?", item.id);
  assert.ok(storyboardJob == null,
    'No content.storyboard job must be queued when voice run failed');

  // And verify state_reason was updated.
  const updated = db.get('SELECT state_reason FROM content_items WHERE id = ?', item.id);
  assert.match(updated.state_reason ?? '', /voice.*not.*made|retry.*voice|voice.*failed/i,
    `state_reason must describe the voice failure; got: "${updated.state_reason}"`);
});

test('Bug 1-chain-b — renderContent throws voice-failure error before any media work', async () => {
  const db = freshDb('render-voice-failed');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Render voice guard test', series: 'ai-in-30', pillar: 'tutorial' });
  const basePkg = packageFromIdea(getIdea('agents-explained'), settings);
  const { id: versionId } = addVersion(db, item.id, { ...basePkg, voice: { engine: 'voxcpm2' } }, { createdBy: 'test' });

  const runId = newId('vr');
  const reason = 'Gemini 503: quota spent';
  db.run(
    `INSERT INTO voice_runs (id, content_id, version_id, status, error, created_at, updated_at)
     VALUES (?, ?, ?, 'failed', ?, ?, ?)`,
    runId, item.id, versionId, reason, nowIso(), nowIso(),
  );

  const { renderContent } = await import('../src/media/render.js');

  // RED: currently renderContent has no voice-run failure guard; it proceeds to synthesis,
  // which then throws a confusing Kaggle/quota error or a missing-asset error.
  // GREEN: throws a clear "The voice was not made: …" error before any media work.
  await assert.rejects(
    renderContent({ db, secrets: {}, settings, contentId: item.id }),
    (err) => {
      assert.match(
        err.message,
        /voice was not made|voice.*not.*made/i,
        `renderContent must throw a clear voice-failure message; got: "${err.message}"`,
      );
      return true;
    },
  );
});

test('Bug 1c-voxcpm2 — voxcpm2 error from synthesiseIndicF5 says "VoxCPM2" not "IndicF5"', async () => {
  const db = freshDb('tts-voxcpm2-naming');
  const settings = settingsFor(db);
  const contentId = newId('cnt');
  const pkg = {
    voice: { engine: 'voxcpm2' },
    presenter: null,
  };
  const scenes = [{ id: 's1', narration: 'Test.', broll: null, claims: [], captions: null }];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-naming-'));
  try {
    const { synthesiseScenes } = await import('../src/media/tts.js');
    // synthesiseIndicF5 throws "No IndicF5 narration for this version yet" when no asset exists.
    // For voxcpm2 that message must be rewritten to say "VoxCPM2" instead of "IndicF5".
    // RED: currently the error message says "IndicF5" (the internal implementation detail leaks out).
    // GREEN: the error says "VoxCPM2" for voxcpm2 provider.
    await assert.rejects(
      synthesiseScenes({ scenes, dir, settings, db, secrets: {}, jobId: null, contentId, pkg }),
      (err) => {
        assert.ok(
          !err.message.includes('IndicF5'),
          `voxcpm2 error must not say "IndicF5"; got: "${err.message}"`,
        );
        assert.match(
          err.message,
          /VoxCPM2|voxcpm2/i,
          `voxcpm2 error should mention VoxCPM2; got: "${err.message}"`,
        );
        return true;
      },
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── Bug 2A: evidence relevance — four real unrelated pages all pass when they should not ──
//
// Root cause: all 4 real unrelated pages have "AI-powered" in their title (→ "powered"
// as a story term match) and potentially "future" in their body text (→ 2 term matches).
// With a min-2 rule those pages still pass, but they are about entirely different stories.
//
// Story: "Sherpa and the future of AI-powered storytelling at Pocket FM"
// Distinctive proper-noun terms (uppercase in the title): sherpa, pocket
// None of the 4 unrelated pages mention either sherpa or pocket.
//
// Expected: pageProblem rejects pages that lack at least one distinctive proper-noun
// story term, regardless of how many generic terms (powered, future, storytelling) appear.

test('Bug 2A — four real unrelated pages with "AI-powered" titles are all rejected as unrelated', async () => {
  const { buildFactPack } = await import('../src/research/fact-pack.js');

  const storyTitle = 'Sherpa and the future of AI-powered storytelling at Pocket FM';

  // 4 real article titles from the live app — each has "AI-powered" in the title.
  // Excerpts also include "future" so that min-2 rule would incorrectly pass them (worst case).
  const unrelatedEvidence = [
    {
      id: 'ev_tc',
      url: 'https://techcrunch.com/chrome-gmail-autofill',
      publisher: 'TechCrunch',
      title: "Chrome's AI-powered autofill can now dig through your Gmail to fill out forms",
      published_at: '2026-10-21',
      trust_tier: 'mainstream',
    },
    {
      id: 'ev_et_moonshot',
      url: 'https://economictimes.com/tech/moonshot-kimi-hacking',
      publisher: 'ET',
      title: 'Moonshot curbs hacking ability in new Kimi model as fears grow over AI-powered cyberattacks',
      published_at: '2026-10-22',
      trust_tier: 'mainstream',
    },
    {
      id: 'ev_mint',
      url: 'https://livemint.com/india-ai-shopping-mckinsey',
      publisher: 'Mint',
      title: 'India ranks second globally in AI-powered shopping, 76% consumers use AI tools: McKinsey',
      published_at: '2026-10-23',
      trust_tier: 'mainstream',
    },
    {
      id: 'ev_thn',
      url: 'https://thehackernews.com/chinese-artex-ai',
      publisher: 'The Hacker News',
      title: 'Chinese hackers use AI-powered Artex to target critical infrastructure',
      published_at: '2026-10-24',
      trust_tier: 'mainstream',
    },
  ];

  // Two related pages: they contain the distinctive terms "sherpa" and "pocket".
  const relatedEvidence = [
    {
      id: 'ev_et_sherpa',
      url: 'https://economictimes.com/tech/sherpa-pocket-fm-ai-storytelling',
      publisher: 'ET',
      title: 'Pocket FM hires Sherpa AI team to build AI-powered storytelling platform',
      published_at: '2026-10-20',
      trust_tier: 'mainstream',
    },
    {
      id: 'ev_tc_pocket',
      url: 'https://techcrunch.com/pocket-fm-sherpa-storytelling',
      publisher: 'TechCrunch',
      title: "Pocket FM's Sherpa acquisition powers its AI-powered storytelling future",
      published_at: '2026-10-20',
      trust_tier: 'mainstream',
    },
  ];

  const PAGE_CONTENT = {
    // Unrelated pages: "AI-powered" in title → "powered"; "future" in excerpt → 2 story-term matches.
    // Yet they say nothing about Sherpa or Pocket FM.
    'https://techcrunch.com/chrome-gmail-autofill': {
      title: "Chrome's AI-powered autofill digs through Gmail",
      description: 'Google launches AI-powered autofill for Chrome.',
      excerpt: 'Google Chrome now uses AI-powered parsing to autofill web forms from Gmail data. The future of browser automation is here as Chrome handles form-filling automatically.',
    },
    'https://economictimes.com/tech/moonshot-kimi-hacking': {
      title: 'Moonshot limits Kimi AI hacking ability over AI-powered cyberattack fears',
      description: 'Moonshot updates Kimi model to curb AI-powered attack capability.',
      excerpt: 'Moonshot has restricted its Kimi model after fears of AI-powered cyberattacks grew. Security experts say the future of AI safety depends on these guardrails.',
    },
    'https://livemint.com/india-ai-shopping-mckinsey': {
      title: 'India second in AI-powered shopping globally, says McKinsey',
      description: 'McKinsey study shows India leads in AI-powered consumer shopping.',
      excerpt: 'India is the second-largest market for AI-powered shopping according to McKinsey. The future of retail is AI-driven personalisation, the report concludes.',
    },
    'https://thehackernews.com/chinese-artex-ai': {
      title: 'Chinese hackers deploy AI-powered Artex malware',
      description: 'Chinese state hackers use AI-powered Artex to attack infrastructure.',
      excerpt: 'Chinese hackers are using AI-powered Artex tools to attack critical infrastructure. Researchers warn the future of state-sponsored hacking is AI-powered automation.',
    },
    // Related pages: contain "Sherpa" and "Pocket" — must stay in sources.
    'https://economictimes.com/tech/sherpa-pocket-fm-ai-storytelling': {
      title: 'Pocket FM hires Sherpa AI team for storytelling platform',
      description: 'Sherpa joins Pocket FM to build AI storytelling.',
      excerpt: 'Pocket FM has brought in the Sherpa AI team to drive its AI-powered storytelling strategy. The Sherpa experts will shape the future of audio content creation at Pocket FM.',
    },
    'https://techcrunch.com/pocket-fm-sherpa-storytelling': {
      title: "Pocket FM and Sherpa build AI storytelling",
      description: "Pocket FM's Sherpa strategy for AI storytelling.",
      excerpt: "Sherpa's technology is central to Pocket FM's AI-powered content strategy. This Sherpa-Pocket FM collaboration will define the future of long-form storytelling.",
    },
  };

  const mockFetchPage = async (url) => ({
    ok: true,
    blocked: false,
    status: 200,
    ...(PAGE_CONTENT[url] ?? { title: url, description: '', excerpt: 'No content.' }),
    finalUrl: url,
    published: '2026-10-21',
  });

  const allEvidence = [...unrelatedEvidence, ...relatedEvidence];
  const pack = await buildFactPack(storyTitle, allEvidence, { fetchPage: mockFetchPage });

  // RED: with the min-2 rule, the 4 unrelated pages each have "powered" + "future" = 2 matches
  // → they PASS and end up in pack.sources (wrong).
  // GREEN: distinctive-term approach requires at least one proper-noun term (sherpa or pocket)
  // → all 4 unrelated pages are in doNotUse; the 2 related pages stay in sources.

  const doNotUseUrls = new Set((pack.doNotUse ?? []).map((d) => d.url));
  const sourceUrls = new Set((pack.sources ?? []).map((s) => s.ev?.url ?? s.url));

  for (const ev of unrelatedEvidence) {
    assert.ok(
      doNotUseUrls.has(ev.url),
      `Unrelated page (publisher: ${ev.publisher}) must be in doNotUse.\n` +
      `  Title: "${ev.title}"\n` +
      `  doNotUse: ${JSON.stringify([...doNotUseUrls])}\n` +
      `  sources: ${JSON.stringify([...sourceUrls])}`,
    );
  }

  for (const ev of relatedEvidence) {
    assert.ok(
      sourceUrls.has(ev.url),
      `Related page (publisher: ${ev.publisher}) must stay in sources, not doNotUse.\n` +
      `  Title: "${ev.title}"\n` +
      `  sources: ${JSON.stringify([...sourceUrls])}\n` +
      `  doNotUse: ${JSON.stringify([...doNotUseUrls])}`,
    );
  }
});

// ─── Review HIGH 1: fullAiNext must be scoped to the specific runId ─────────────
//
// Scenario: run 1 succeeds and enqueueing voice_done with its runId; before the job
// is processed, run 2 (a retry) is submitted and fails.  Without scoping, fullAiNext
// fetches the LATEST run (run 2, failed) and stalls the chain even though run 1 is done.
//
// Fix: voice-runs.js embeds the runId in the voice_done payload; fullAiNext reads that
// run directly (falling back to version-scoped latest for old payloads without runId).

test('Review HIGH 1 — fullAiNext scoped to runId proceeds despite a later failed run', async () => {
  const db = freshDb('fullai-runid-scoped');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Scoped run test', series: 'ai-in-30', pillar: 'tutorial' });
  const basePkg = packageFromIdea(getIdea('agents-explained'), settings);
  const { id: versionId } = addVersion(db, item.id, { ...basePkg, voice: { engine: 'voxcpm2' } }, { createdBy: 'test' });

  // run 1: succeeded (this is the run voice_done was enqueued for).
  const run1Id = newId('vr');
  db.run(
    `INSERT INTO voice_runs (id, content_id, version_id, status, created_at, updated_at)
     VALUES (?, ?, ?, 'done', ?, ?)`,
    run1Id, item.id, versionId, nowIso(), nowIso(),
  );

  // run 2: failed later (a retry that crashed — must NOT affect run 1's voice_done job).
  const run2Id = newId('vr');
  db.run(
    `INSERT INTO voice_runs (id, content_id, version_id, status, error, created_at, updated_at)
     VALUES (?, ?, ?, 'failed', 'Gemini quota exceeded', ?, ?)`,
    run2Id, item.id, versionId, nowIso(), nowIso(),
  );

  const { fullAiNext } = await import('../src/content/full-ai.js');

  // RED: without runId scoping, fullAiNext fetches latest run (run2, failed) → returns queued=null.
  // GREEN: when runId=run1Id is passed, fullAiNext checks run 1 (done) → queues storyboard.
  const result = await fullAiNext({
    db, secrets: {}, settings, contentId: item.id, step: 'voice_done', runId: run1Id,
  });

  assert.equal(result.queued, 'content.storyboard',
    `fullAiNext with runId of succeeded run must queue storyboard even when a later run failed; got queued="${result.queued}"`);
});

// ─── Review HIGH 2: render.js must not block when a usable narration asset exists ─
//
// Scenario: run 1 ok → voice_narration asset created with matching fingerprint.
// Render attempt fails for an unrelated reason.  Run 2 is submitted as a retry → fails.
// Without the asset check, the render guard sees run 2 as latest+failed and blocks
// with "The voice was not made", even though run 1's narration is usable.
//
// Fix: before blocking, check whether a voice_narration asset with a matching
// narration fingerprint (or a pinned narrationAssetId) already exists.

test('Review HIGH 2 — renderContent not blocked when matching voice_narration asset exists', async () => {
  const crypto = await import('node:crypto');
  const { speechText } = await import('../src/media/tts.js');

  const db = freshDb('render-voice-asset-exists');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Narration asset guard test', series: 'ai-in-30', pillar: 'tutorial' });
  const basePkg = packageFromIdea(getIdea('agents-explained'), settings);
  const { id: versionId } = addVersion(db, item.id, { ...basePkg, voice: { engine: 'voxcpm2' } }, { createdBy: 'test' });
  const pkg = { ...basePkg, voice: { engine: 'voxcpm2' } };

  // Compute the narration fingerprint the same way synthesiseIndicF5 does.
  const scenes = pkg.scenes ?? [];
  const fp = crypto.default.createHash('sha256')
    .update(scenes.filter((s) => s.narration).map((s) => speechText(s.narration)).join('\n'))
    .digest('hex');

  // Insert a voice_narration asset with the matching fingerprint (simulates run 1 success).
  const assetId = newId('ast');
  db.run(
    `INSERT INTO assets
       (id, kind, path, original_name, sha256, origin, license, attribution,
        usage_rights, rights_note, platforms_allowed_json, voice_consent,
        illustrative, privacy_checked, content_id, created_at, meta_json)
     VALUES (?, 'voice_narration', 'fake/vo.wav', 'vo.wav', 'aabbcc', 'generated',
             NULL, NULL, 'owned', NULL, '["youtube"]', 1, 0, 1, ?, ?, ?)`,
    assetId, item.id, nowIso(),
    JSON.stringify({ narrationFingerprint: fp }),
  );

  // run 1: done (created the asset above).
  const run1Id = newId('vr');
  db.run(
    `INSERT INTO voice_runs (id, content_id, version_id, status, created_at, updated_at)
     VALUES (?, ?, ?, 'done', ?, ?)`,
    run1Id, item.id, versionId, nowIso(), nowIso(),
  );
  // run 2: failed (a later retry).
  const run2Id = newId('vr');
  db.run(
    `INSERT INTO voice_runs (id, content_id, version_id, status, error, created_at, updated_at)
     VALUES (?, ?, ?, 'failed', 'Gemini 503: quota', ?, ?)`,
    run2Id, item.id, versionId, nowIso(), nowIso(),
  );

  const { renderContent } = await import('../src/media/render.js');

  // RED: without the asset check, the guard sees run2 (failed) and throws "The voice was not made".
  // GREEN: guard finds a matching narration asset → does not throw that message; it may fail later
  //        for an unrelated reason (e.g. missing media files), but not the voice guard.
  await assert.rejects(
    renderContent({ db, secrets: {}, settings, contentId: item.id }),
    (err) => {
      assert.ok(
        !err.message.includes('The voice was not made'),
        `When a matching narration asset exists, render must NOT be blocked by the voice guard.\n` +
        `Got: "${err.message}"`,
      );
      return true;
    },
  );
});

// ─── Review MEDIUM: voxcpm2 wrapped error must preserve err.stack ─────────────

test('Review MEDIUM — voxcpm2 error preserves err.stack', async () => {
  const db = freshDb('tts-voxcpm2-stack');
  const settings = settingsFor(db);
  const contentId = newId('cnt');
  const pkg = { voice: { engine: 'voxcpm2' }, presenter: null };
  const scenes = [{ id: 's1', narration: 'Test.', broll: null, claims: [], captions: null }];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-stack-'));
  try {
    const { synthesiseScenes } = await import('../src/media/tts.js');
    // RED: currently the wrapped error uses Object.assign which skips non-enumerable
    //      properties like stack → err.stack is undefined on the rethrown error.
    // GREEN: the wrapped error explicitly copies stack so it is always defined.
    await assert.rejects(
      synthesiseScenes({ scenes, dir, settings, db, secrets: {}, jobId: null, contentId, pkg }),
      (err) => {
        assert.ok(err.stack != null && err.stack.length > 0,
          `Wrapped voxcpm2 error must have a stack trace; got: ${JSON.stringify(err.stack)}`);
        return true;
      },
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── Bug 2B: render must be blocked when pkg.factCheck.ok === false ────────────
//
// Current bug: factPackCheck runs only in QC (post-render). A script whose narration
// uses numbers not confirmed by the fact pack can still be rendered.
//
// Expected: renderContent throws a conflict error before doing any media work
// when pkg.factCheck.ok === false (the pre-written factCheck field on the package).

test('Bug 2B — renderContent blocked when factCheck.ok is false', async () => {
  const db = freshDb('render-factcheck');
  const settings = settingsFor(db);

  // We need a content item + version so that the version check passes, then we
  // override the package via packageHint to inject a failed factCheck.
  const item = createContentItem(db, { title: 'Fact check guard test', series: 'ai-in-30', pillar: 'tutorial' });
  const basePkg = packageFromIdea(getIdea('agents-explained'), settings);
  addVersion(db, item.id, basePkg, { createdBy: 'test' });

  const pkgWithFailedFacts = {
    ...basePkg,
    factCheck: {
      ok: false,
      problems: ['Score 47% not in confirmed facts', 'Date "October 2026" single-source'],
    },
  };

  const { renderContent } = await import('../src/media/render.js');

  // RED: currently renderContent has no factCheck pre-render guard; it proceeds
  // past this point and eventually throws a different error (missing media, etc.)
  // or succeeds, so assert.rejects either fails (resolved) or fails (wrong message).
  // GREEN: renderContent throws a conflict about the fact check before any media work.
  await assert.rejects(
    renderContent({
      db,
      secrets: {},
      settings,
      contentId: item.id,
      packageHint: pkgWithFailedFacts,
    }),
    (err) => {
      assert.match(
        err.message,
        /fact.*pack|fact.*check|confirmed.*fact|script.*number/i,
        `renderContent must block with a fact-pack message; got: "${err.message}"`,
      );
      return true;
    },
  );
});
