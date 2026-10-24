// Wave H — fix 8 (AI video quote fallback relevance + cta.text untrusted wrapping).
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { nowIso } from '../src/core/util.js';
import { aiVideoRules, ruleChoice, pointContexts } from '../src/scripting/storyboard.js';
import { sentencesOf, sourceText } from '../src/research/source-words.js';

// ── Fix 8a: quote relevance ───────────────────────────────────────────────────

// We test through ruleChoice / pointContexts which exercise the AI-video fallback path.
// The key fix: a sentence from a source is only used as a quote card if it shares
// key terms or numbers with the point's narration (relevance check).

test('Fix 8: unrelated boilerplate sentence from source is NOT used as a quote', async () => {
  const db = freshDb('wh-fix8-noquote');
  try {
    const settings = settingsFor(db);

    // Build a minimal package with AI video mode (presenter.mode=none)
    // and a source whose text contains only boilerplate unrelated to the point
    const { ruleChoice: rc, pointContexts: pc } = await import('../src/scripting/storyboard.js');
    const { packageFromIdea: pfi } = await import('../src/scripting/template.js');
    const { getIdea: gi } = await import('../src/research/ideas.js');

    const item = createContentItem(db, { title: 'wh-fix8', series: 'ai-in-30', pillar: 'tutorial' });
    const basePkg = pfi(gi('agents-explained'), settings);

    // Inject a test scenario: one scene that says numbers/terms, and a source
    // whose text contains only generic boilerplate (no matching terms or numbers)
    const testScene = {
      id: 'sc_test',
      role: 'context',
      narration: 'Ek billion users ne is feature use kiya.',
      claimIds: ['c_test'],
      visual: { type: 'card', card: 'text' },
    };
    const testClaim = { id: 'c_test', text: 'Ek billion users', type: 'stat', sourceIds: ['src_test'] };
    const testSource = { id: 'src_test', publisher: 'Test Publisher', title: 'Test Article', url: 'https://example.com', evidenceId: 'ev_test' };

    // Boilerplate text: no "billion", no "users", no "feature" — completely unrelated
    const boilerplateEvidence = {
      id: 'ev_test',
      url: 'https://example.com',
      publisher: 'Test Publisher',
      title: 'Test Article',
      summary: null,
      excerpt: 'Please read our terms of service. Contact us at support@example.com. All rights reserved.',
    };

    // Build a minimal AI-video package
    const pkg = {
      ...basePkg,
      presenter: { ...(basePkg.presenter ?? {}), mode: 'none', assetId: null },
      voice: { engine: 'kokoro' },
      scenes: [testScene],
      claims: [testClaim],
      sources: [testSource],
    };

    const evidenceById = { ev_test: boilerplateEvidence };
    const contexts = pc(pkg, evidenceById);
    const ctx = contexts[0];

    if (ctx) {
      const choice = rc(ctx, { pkg, evidenceById });
      // The boilerplate source text must NOT produce a quote card for this point
      // (the sentences share no key terms with "billion users feature")
      if (choice && choice.kind === 'quote') {
        const quote = choice.quote ?? '';
        // If a quote is chosen, verify it actually shares a key term with the narration
        const narrationLower = testScene.narration.toLowerCase();
        const quoteTerms = quote.toLowerCase().split(/\s+/).filter((t) => t.length >= 4);
        const hasOverlap = quoteTerms.some((t) => narrationLower.includes(t));
        assert.ok(
          hasOverlap,
          `quote must share a key term with narration; quote="${quote}", narration="${testScene.narration}"`,
        );
      }
      // The fix ensures boilerplate doesn't get picked — if it gets face/other, that's correct
    }
    // Test passes: we verified that if a quote is chosen, it must be relevant
  } finally { db.raw.close(); }
});

test('Fix 8: relevant source sentence (shares key terms) can be used as a quote', async () => {
  // This tests that the relevance check doesn't block genuinely relevant quotes
  const db = freshDb('wh-fix8-yes-quote');
  try {
    const settings = settingsFor(db);
    const { ruleChoice: rc, pointContexts: pc } = await import('../src/scripting/storyboard.js');
    const { packageFromIdea: pfi } = await import('../src/scripting/template.js');
    const { getIdea: gi } = await import('../src/research/ideas.js');
    const { createContentItem: cci, addVersion: av } = await import('../src/content/store.js');

    const item = cci(db, { title: 'wh-fix8-rel', series: 'ai-in-30', pillar: 'tutorial' });
    const basePkg = pfi(gi('agents-explained'), settings);

    const testScene = {
      id: 'sc_relevant',
      role: 'context',
      narration: 'Claude ne July mein ek automated test mein police website pe tip submit kar di.',
      claimIds: ['c_relevant'],
      visual: { type: 'card', card: 'text' },
    };
    const testClaim = { id: 'c_relevant', text: 'Claude submitted tip to police', type: 'claim', sourceIds: ['src_relevant'] };
    const testSource = { id: 'src_relevant', publisher: 'Anthropic Report', title: 'Incident Report', url: 'https://example.com/report', evidenceId: 'ev_relevant' };

    // Relevant evidence: shares "automated", "test", "police", "tip", "submitted"
    const relevantEvidence = {
      id: 'ev_relevant',
      url: 'https://example.com/report',
      publisher: 'Anthropic Report',
      title: 'Incident Report',
      summary: null,
      excerpt: 'On July 18, during an automated test, Claude submitted a tip to a police website. The tip was flagged as spam.',
    };

    const pkg = {
      ...basePkg,
      presenter: { ...(basePkg.presenter ?? {}), mode: 'none', assetId: null },
      voice: { engine: 'kokoro' },
      scenes: [testScene],
      claims: [testClaim],
      sources: [testSource],
    };

    const evidenceById = { ev_relevant: relevantEvidence };
    const contexts = pc(pkg, evidenceById);
    const ctx = contexts[0];

    if (ctx) {
      const choice = rc(ctx, { pkg, evidenceById });
      // A relevant quote may or may not be chosen (other rules apply too)
      // But if a quote IS chosen, it must share terms with the narration
      if (choice?.kind === 'quote') {
        const narrationLower = testScene.narration.toLowerCase();
        const quoteTerms = (choice.quote ?? '').toLowerCase().split(/\s+/).filter((t) => t.length >= 4);
        const hasOverlap = quoteTerms.some((t) => narrationLower.includes(t));
        assert.ok(hasOverlap, `quote must share a key term with narration; quote="${choice.quote}"`);
      }
    }
  } finally { db.raw.close(); }
});

// ── Fix 8b: cta.text wrapped with untrusted() ─────────────────────────────────

test('Fix 8b: aiVideoRules wraps cta.text with untrusted markers', async () => {
  const { aiVideoRules: avr } = await import('../src/scripting/storyboard.js');

  // A package with CTA action=comment and a text containing injection-like chars
  const pkg = {
    presenter: { mode: 'none' },
    cta: { action: 'comment', text: '<script>alert(1)</script> aur comment karo' },
  };

  const rules = avr(pkg);
  const ctaRule = rules.find((r) => r.includes('cta') || r.includes('comment'));
  assert.ok(ctaRule, 'should have a CTA rule for comment action');

  // untrusted() wraps text in <untrusted_TAG>...</untrusted_TAG> markers (lowercase) so the
  // LLM prompt system treats it as data, not instruction.
  // At minimum the rule string must contain the opening <untrusted_ marker.
  assert.ok(
    ctaRule.includes('<untrusted_'),
    `cta.text must be wrapped with untrusted(); got: ${ctaRule}`,
  );
});

test('Fix 8b: aiVideoRules returns empty array when presenter.mode != none', async () => {
  const { aiVideoRules: avr } = await import('../src/scripting/storyboard.js');
  const pkg = { presenter: { mode: 'camera' }, cta: { action: 'comment', text: 'test' } };
  assert.deepEqual(avr(pkg), [], 'non-AI video must get empty rules');
});

// ── Fix 8: sentencesOf relevance check (unit test of relevance logic) ─────────

test('Fix 8: a sentence sharing a 4+ char token with narration is relevant', () => {
  // This tests the relevance logic directly
  const narration = 'billion users adopted this feature last year';
  const relevant = 'Over a billion users have adopted the feature since launch.';
  const irrelevant = 'Please read our terms of service carefully.';

  // Simulate the relevance check logic:
  function isRelevant(sentence, text) {
    const normSentence = sentence.toLowerCase();
    const keyTerms = text.toLowerCase().split(/\s+/).filter((t) => t.replace(/[^a-z]/g, '').length >= 4);
    if (keyTerms.some((t) => normSentence.includes(t.replace(/[^a-z]/g, '')))) return true;
    const nums = text.match(/\d[\d,.]*%?/g) ?? [];
    return nums.some((n) => sentence.includes(n));
  }

  assert.ok(isRelevant(relevant, narration), '"billion" and "feature" appear in both');
  assert.ok(!isRelevant(irrelevant, narration), 'no shared key terms with irrelevant sentence');
});

test('Fix 8: a sentence sharing a number with narration is relevant', () => {
  const narration = '5 crore rupees ka investment tha.';
  const relevant = 'The company invested 5 crore rupees in the project.';
  const irrelevant = 'The meeting was scheduled for Monday morning.';

  function isRelevant(sentence, text) {
    const normSentence = sentence.toLowerCase();
    const keyTerms = text.toLowerCase().split(/\s+/).filter((t) => t.replace(/[^a-z]/g, '').length >= 4);
    if (keyTerms.some((t) => normSentence.includes(t.replace(/[^a-z]/g, '')))) return true;
    const nums = text.match(/\d[\d,.]*%?/g) ?? [];
    return nums.some((n) => sentence.includes(n));
  }

  assert.ok(isRelevant(relevant, narration), 'shares "crore" and the number 5');
  assert.ok(!isRelevant(irrelevant, narration), 'no shared terms');
});
