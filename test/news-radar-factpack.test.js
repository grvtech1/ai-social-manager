// news-radar: fact pack — build a sourced, quote-verified fact set before scripting.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFactPack, rejectReason } from '../src/research/fact-pack.js';

// A minimal mock fetch function
function mockFetch(pages) {
  return async (url) => {
    if (url in pages) {
      const page = pages[url];
      return { ok: page.ok !== false, status: page.status ?? 200, text: page.text ?? '' };
    }
    return { ok: false, status: 404, text: '' };
  };
}

test('buildFactPack: extracts verified facts from 3 independent sources', async () => {
  const fetch = mockFetch({
    'https://krebs.example/php': {
      text: `PHP maintainers released emergency patches for two critical vulnerabilities. CVE-2026-109618 has a CVSS score of 9.2. Up to 70 percent of all websites use PHP. Researchers at California Institute used OpenAI to find the flaw.`,
    },
    'https://ars.example/php': {
      text: `The PHP Foundation confirmed that CVE-2026-109618 allows remote code execution. PHP is used by approximately 70 percent of websites worldwide. The researchers used AI tools to discover the vulnerability.`,
    },
    'https://bleeping.example/php': {
      text: `Emergency patches were issued for PHP addressing CVE-2026-109618 and CVE-2026-109619. Both carry a CVSS severity of 9.2 out of 10. PHP runs on about 70% of web servers globally.`,
    },
  });

  const evidence = [
    { url: 'https://krebs.example/php', publisher: 'Krebs on Security', trust_tier: 'reputable', published_at: '2026-10-21T14:00:00Z', title: 'Widespread PHP Flaw May Cause Many Site Outages Today' },
    { url: 'https://ars.example/php', publisher: 'Ars Technica', trust_tier: 'reputable', published_at: '2026-10-21T10:00:00Z', title: 'PHP maintainers warn of critical security patches' },
    { url: 'https://bleeping.example/php', publisher: 'Bleeping Computer', trust_tier: 'reputable', published_at: '2026-10-21T09:00:00Z', title: 'PHP2Shell: emergency patches for two critical CVEs' },
  ];

  const pack = await buildFactPack('PHP2Shell security incident', evidence, { fetch });

  assert.ok(pack.facts.length >= 1, `should have facts, got ${pack.facts.length}`);
  assert.ok(pack.sources.length >= 3, 'should have 3 sources');
  assert.ok(pack.doNotUse.length === 0, 'no do-not-use items for good sources');

  // Every fact must have a URL and a source name
  for (const fact of pack.facts) {
    assert.ok(fact.url, 'fact has URL');
    assert.ok(fact.source, 'fact has source name');
    assert.ok(fact.quote, 'fact has a quote');
    assert.ok(fact.date, 'fact has a date');
  }

  // 70% stat should appear (multi-source = confirmed)
  const seventyPct = pack.facts.find((f) => /70/.test(f.quote));
  assert.ok(seventyPct, 'the 70% statistic should be in the fact pack');
  assert.ok(!seventyPct.singleSource, '70% confirmed by multiple sources (not single-source)');
});

test('buildFactPack: single-source facts are marked singleSource', async () => {
  const fetch = mockFetch({
    'https://source1.example/story': {
      text: 'This is a unique claim found only here: 99 percent of all systems are affected.',
    },
  });

  const evidence = [
    { url: 'https://source1.example/story', publisher: 'Source One', trust_tier: 'reputable', published_at: '2026-10-21T10:00:00Z', title: 'Story Title' },
  ];

  const pack = await buildFactPack('Unique claim story', evidence, { fetch });
  // All facts from a single source should be marked as single-source
  for (const fact of pack.facts) {
    assert.ok(fact.singleSource, `single-source fact should be marked: "${fact.quote}"`);
  }
});

test('buildFactPack: URLs that do not load go to doNotUse list', async () => {
  const fetch = mockFetch({
    'https://good.example/story': {
      text: 'The vulnerability affects 70% of websites running PHP.',
    },
    // bad URL is not in pages map → 404
  });

  const evidence = [
    { url: 'https://good.example/story', publisher: 'Good Source', trust_tier: 'reputable', published_at: '2026-10-21T10:00:00Z', title: 'Good story' },
    { url: 'https://bad.example/story', publisher: 'Bad Source', trust_tier: 'community', published_at: '2026-10-21T10:00:00Z', title: 'Bad story' },
  ];

  const pack = await buildFactPack('Story', evidence, { fetch });
  assert.ok(pack.doNotUse.some((d) => d.url === 'https://bad.example/story'), 'failed URL goes to doNotUse');
  assert.ok(pack.doNotUse.find((d) => d.url === 'https://bad.example/story').reason.includes('load'), 'reason mentions load failure');
});

test('buildFactPack: number disagreements are flagged', async () => {
  const fetch = mockFetch({
    'https://src1.example': { text: 'The CVSS score is 9.2 out of 10.' },
    'https://src2.example': { text: 'The vulnerability has a CVSS score of 9.8.' },
  });

  const evidence = [
    { url: 'https://src1.example', publisher: 'Source 1', trust_tier: 'reputable', published_at: '2026-10-21T10:00:00Z', title: 'PHP CVE score 9.2' },
    { url: 'https://src2.example', publisher: 'Source 2', trust_tier: 'reputable', published_at: '2026-10-21T10:00:00Z', title: 'PHP CVE score 9.8' },
  ];

  const pack = await buildFactPack('PHP CVE CVSS score', evidence, { fetch });
  assert.ok(pack.numberDisagreements.length >= 1, 'number disagreement should be flagged');
  const d = pack.numberDisagreements[0];
  assert.ok(d.values.includes('9.2') || d.values.includes('9.8'), 'both values in disagreement');
  assert.ok(d.useInstead, 'useInstead suggestion present ("critical" or "severe")');
});

test('rejectReason: returns a reason when a URL cannot be used', () => {
  assert.match(rejectReason({ ok: false, status: 404 }), /404|not found/i);
  assert.match(rejectReason({ ok: false, status: 403 }), /403|blocked/i);
  assert.equal(rejectReason({ ok: true, status: 200 }), null);
});
