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

// ─── Bug 2A: evidence relevance — unrelated page passes pageProblem ───────────
//
// Current bug: pageProblem only rejects a page when zero story terms appear
// (shareOf === 0). A page that mentions only one or two generic story terms
// (like "future" or "powered") passes, even though it is about a different story.
//
// Expected: at least a meaningful fraction of specific story terms must appear;
// a page that shares only generic overlap is put in doNotUse.

test('Bug 2A — pageProblem: page with only generic story-term overlap is rejected as unrelated', async () => {
  const { buildFactPack } = await import('../src/research/fact-pack.js');

  // Story: "Sherpa and the future of AI-powered storytelling at Pocket FM"
  // story.terms after GENERIC filter ≈ { sherpa, future, powered, storytelling, pocket }
  const storyTitle = 'Sherpa and the future of AI-powered storytelling at Pocket FM';

  // Unrelated article: only ONE story term ("future") appears in the page text.
  // With the current `=== 0` guard, 1 matching term is enough to PASS (bug).
  // After the fix, 3+ term stories require at least 2 matching story terms.
  const evidence = [{
    id: 'ev_unrelated',
    url: 'https://example.com/chrome-autofill-update',
    publisher: 'TechCrunch',
    title: 'Chrome autofill improvements for Gmail users',
    published_at: '2026-10-01',
    trust_tier: 'mainstream',
  }];

  const mockFetchPage = async (url) => ({
    ok: true,
    blocked: false,
    status: 200,
    title: 'Chrome browser autofill improvements',
    description: 'Google Chrome updates autofill for Gmail.',
    // Only "future" matches a story term — the other story-specific terms
    // (sherpa, powered, storytelling, pocket) are absent.
    excerpt: 'TechCrunch reports on Chrome browser improvements. Google unveiled autofill changes for users. These will shape the future of browsing experiences.',
    finalUrl: url,
    published: '2026-10-01',
  });

  const pack = await buildFactPack(storyTitle, evidence, { fetchPage: mockFetchPage });

  // RED: currently the page passes (shareOf > 0 due to "future"/"powered" overlap) and
  // ends up in pack.sources, not in pack.doNotUse.
  // GREEN: after raising the shareOf threshold, the page is in doNotUse.
  assert.ok(
    pack.doNotUse.some((d) => d.url === evidence[0].url),
    `Page that shares only generic terms with the story should be in doNotUse.\n` +
    `doNotUse: ${JSON.stringify(pack.doNotUse)}\n` +
    `sources: ${JSON.stringify(pack.sources?.map((s) => s.url) ?? [])}`,
  );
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
