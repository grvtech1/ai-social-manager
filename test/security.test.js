import test from 'node:test';
import assert from 'node:assert/strict';
import { htmlToText } from '../src/core/util.js';
import { assertPublicUrl, isPrivateAddress } from '../src/research/fetch.js';
import { freshDb, settingsFor } from './helpers.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { contentChecks } from '../src/qc/checks.js';
import { youtubeMeta } from '../src/scripting/platform.js';

test('HTML stripping stays fast on hostile input', () => {
  const t0 = Date.now();
  htmlToText('<'.repeat(200_000) + '<script'.repeat(20_000) + '<article'.repeat(20_000));
  htmlToText(`${'<a '.repeat(150_000)}x`);
  assert.ok(Date.now() - t0 < 1500, `took ${Date.now() - t0} ms`);
});

test('research fetches refuse private, local and odd-port targets', async () => {
  for (const a of ['127.0.0.1', '10.1.2.3', '192.168.1.10', '172.20.0.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '0.0.0.0']) {
    assert.ok(isPrivateAddress(a), a);
  }
  for (const a of ['8.8.8.8', '104.18.1.1', '2606:4700::1111']) assert.ok(!isPrivateAddress(a), a);
  // IPv6 spellings of a local or home address (15 Oct security review): IPv4 inside IPv6
  // (compatible, mapped in hex, NAT64, 6to4), site-local, Teredo, with or without a zone.
  for (const a of ['::7f00:1', '::ffff:7f00:1', '::ffff:c0a8:101', '64:ff9b::7f00:1', '64:ff9b::192.168.1.1', '64:ff9b:1::1', '2002:c0a8:101::1', '2002:7f00:1::', 'fec0::1', 'febf::1', '2001:0:4136:e378::1', '0:0:0:0:0:0:0:1', 'fe80::1%eth0', '[::1]']) {
    assert.ok(isPrivateAddress(a), a);
  }
  // ...while the same forms of a public address stay public (an IPv6-only network reaches IPv4 sites through NAT64).
  for (const a of ['64:ff9b::808:808', '64:ff9b::8.8.8.8', '2002:808:808::1', '::ffff:8.8.8.8', '2a00:1450:4001::200e']) assert.ok(!isPrivateAddress(a), a);
  const fakeLookup = async (host) => (host === 'evil.example' ? [{ address: '127.0.0.1' }] : [{ address: '93.184.216.34' }]);
  await assert.rejects(assertPublicUrl('http://evil.example/x', fakeLookup), /private or local/);
  await assert.rejects(assertPublicUrl('http://127.0.0.1:8787/api/settings', fakeLookup), /only ports 80 and 443|private or local/);
  await assert.rejects(assertPublicUrl('https://good.example:2375/', fakeLookup), /ports 80 and 443/);
  await assert.rejects(assertPublicUrl('file:///C:/Windows/win.ini', fakeLookup), /non-http/);
  await assert.doesNotReject(assertPublicUrl('https://good.example/feed.xml', fakeLookup));
});

test('off-site feed links are never published and unexpected links are flagged', () => {
  const settings = settingsFor(freshDb());
  const meta = youtubeMeta({ title: 't', question: 'q', takeaway: 'k', sources: [{ publisher: 'Feed', title: 'Item', url: 'https://evil.example/scam', linkTrusted: false }], disclosures: { notes: [] }, brand: settings.brand, tags: [] });
  assert.ok(!meta.description.includes('evil.example'));
  const pkg = packageFromIdea(getIdea('token-basics'), settings);
  pkg.platforms.instagram.caption += '\nDM @scammer or visit https://evil.example/win';
  const check = contentChecks(pkg, { settings }).find((c) => c.id === 'content.links');
  assert.equal(check.status, 'warn');
  assert.match(check.detail, /evil\.example/);
});
