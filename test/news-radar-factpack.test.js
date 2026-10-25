// news-radar: the fact pack is strict. A fact counts only when its words are on a page that was really fetched, and
// only two independent sources (different publishers, not copies of one story) make it usable in a script. Links that
// do not load, or load something else, go to "do not use" with the reason. 25 Oct 2026: an earlier research agent
// made up 5 of 7 links for the PHP2Shell story; nothing like that may pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFactPack, rejectReason, usableFacts } from '../src/research/fact-pack.js';
import { saysWordForWord } from '../src/research/source-words.js';
import { ALL_EVIDENCE, PHP2SHELL_TOPIC, recordedFetch, recordedText } from './php2shell-fixture.js';

// A stand-in for fetchPage: each URL answers with the page given for it, a thrown error, or a 404.
function pagesAt(map) {
  const calls = [];
  const fetchPage = async (url) => {
    calls.push(url);
    const p = map[url];
    if (!p) return { status: 404, ok: false, blocked: false, finalUrl: url, title: 'Page not found', description: '', published: null, excerpt: '' };
    if (p.error) throw new Error(p.error);
    return { status: p.status ?? 200, ok: p.ok ?? (p.status ?? 200) < 400, blocked: Boolean(p.blocked), finalUrl: p.finalUrl ?? url, title: p.title ?? '', description: p.description ?? '', published: p.published ?? null, excerpt: p.text ?? '' };
  };
  return { fetchPage, calls };
}

const ev = (url, publisher, extra = {}) => ({ url, publisher, title: extra.title ?? '', published_at: extra.published_at ?? '2026-10-21T10:00:00Z', trust_tier: extra.trust_tier ?? 'reputable', summary: extra.summary ?? null });

const TOPIC = 'PHP2Shell: critical PHP flaws CVE-2026-109618 and CVE-2026-109619';
const KREBS = 'The PHP bugs CVE-2026-109618 and CVE-2026-109619 affect all web servers running PHP 5.4 or later. Krebs readers asked about hosting plans.';
const WIZ = 'Wiz Research found that CVE-2026-109618 and CVE-2026-109619 hit PHP web servers back to version 5.4. The team used AI models in the research.';

test('a fact counts only when its quote is on a fetched page word for word (spacing and curly quotes aside)', async () => {
  const { fetchPage } = pagesAt({
    'https://krebs.example/php': { text: `PHP maintainers released "emergency" patches for two critical flaws in PHP. ${KREBS}` },
    'https://wiz.example/php': { text: WIZ },
  });
  const claims = [
    { url: 'https://krebs.example/php', quote: 'PHP  maintainers released “emergency”\npatches for two critical flaws' },
    { url: 'https://krebs.example/php', quote: 'PHP maintainers released patches for three critical flaws' },
  ];
  const pack = await buildFactPack(TOPIC, [ev('https://krebs.example/php', 'Krebs on Security'), ev('https://wiz.example/php', 'Wiz')], { fetchPage, claims });
  assert.equal(pack.rejected.length, 1, 'the claim that is not on the page is rejected');
  assert.match(pack.rejected[0].quote, /three critical flaws/);
  assert.match(pack.rejected[0].reason, /not on the page word for word/);
  assert.ok(pack.facts.some((f) => /emergency/.test(f.quote)), 'the claim whose words are on the page is kept');
  for (const f of pack.facts) {
    const page = f.url === 'https://krebs.example/php' ? `PHP maintainers released "emergency" patches for two critical flaws in PHP. ${KREBS}` : WIZ;
    assert.ok(saysWordForWord(page, f.quote), `fact quote is on its page: ${f.quote}`);
  }
});

test('words from a feed summary or from a page that did not load never become facts', async () => {
  const { fetchPage } = pagesAt({ 'https://wiz.example/php': { text: WIZ } });
  const evidence = [
    ev('https://wiz.example/php', 'Wiz'),
    ev('https://gone.example/php', 'Gone News', { summary: 'CVE-2026-109618 and CVE-2026-109619 hit 90% of PHP web servers, Gone News says.' }),
  ];
  const claims = [{ url: 'https://gone.example/php', quote: 'hit 90% of PHP web servers' }];
  const pack = await buildFactPack(TOPIC, evidence, { fetchPage, claims });
  assert.ok(!pack.facts.some((f) => /90%/.test(f.quote)), 'nothing from the summary of a page that never loaded');
  assert.ok(!pack.facts.some((f) => f.url === 'https://gone.example/php'));
  assert.match(pack.rejected[0].reason, /could not be loaded/i);
});

test('a fact in fewer than 2 independent sources is single-source and not usable in the script', async () => {
  const { fetchPage } = pagesAt({
    'https://krebs.example/php': { text: `${KREBS} About 2.58 million hosts run PHP, a scan by Censys found.` },
    'https://wiz.example/php': { text: WIZ },
  });
  const pack = await buildFactPack(TOPIC, [ev('https://krebs.example/php', 'Krebs on Security'), ev('https://wiz.example/php', 'Wiz')], { fetchPage });
  const cve = pack.facts.find((f) => /CVE-2026-109618/.test(f.quote));
  assert.ok(cve, 'the CVE fact is in the pack');
  assert.equal(cve.singleSource, false);
  assert.equal(cve.sources, 2);
  assert.equal(cve.usable, true);
  const censys = pack.facts.find((f) => /2\.58 million/.test(f.quote));
  assert.ok(censys, 'the one-source fact is listed for him to double-check');
  assert.equal(censys.singleSource, true);
  assert.equal(censys.usable, false);
  assert.ok(!usableFacts(pack).includes(censys));
});

test('two pages of one site, or one publisher on two web addresses, are one source', async () => {
  const { fetchPage } = pagesAt({
    'https://www.krebs.example/a': { text: KREBS },
    'https://news.krebs.example/b': { text: WIZ },
    'https://feeds.example-feeds.com/krebs': { text: WIZ },
  });
  const evidence = [ev('https://www.krebs.example/a', 'Krebs on Security'), ev('https://news.krebs.example/b', 'Krebs Daily'), ev('https://feeds.example-feeds.com/krebs', 'Krebs on Security')];
  const pack = await buildFactPack(TOPIC, evidence, { fetchPage });
  assert.equal(pack.independentSources, 1);
  assert.ok(pack.facts.every((f) => f.singleSource), 'one source agreeing with itself confirms nothing');
});

test('a syndicated copy on another site is the same source, not a second one', async () => {
  const wire = 'Oct 21 (Reuters) - Several government, school and hospital websites in Europe were taken offline on Wednesday as organizations rushed to protect themselves from two critical security flaws in PHP. CERT-EU had warned that organizations unable to apply fixes in time should consider taking affected sites offline. The Dutch government was among those that took sites offline as a precaution.';
  const copy = 'Several government, school and hospital websites in Europe were taken offline on Wednesday as organizations rushed to protect themselves from two critical security flaws in PHP. CERT-EU had warned that organizations unable to apply fixes in time should consider taking affected sites offline. The Dutch government was among those that took sites offline as a precaution. Our reporters added this line.';
  const { fetchPage } = pagesAt({ 'https://www.thestar.example.my/factbox': { text: wire }, 'https://daily.example.com/php-offline': { text: copy } });
  const pack = await buildFactPack(TOPIC, [ev('https://www.thestar.example.my/factbox', 'The Star', { published_at: '2026-10-21T23:24:00Z' }), ev('https://daily.example.com/php-offline', 'Example Daily', { published_at: '2026-10-22T08:00:00Z' })], { fetchPage });
  assert.equal(pack.independentSources, 1, 'a copy adds no independent source');
  const copied = pack.sources.find((s) => s.url === 'https://daily.example.com/php-offline');
  assert.equal(copied.copyOf, pack.sources.find((s) => s.url === 'https://www.thestar.example.my/factbox').id);
  assert.equal(usableFacts(pack).length, 0, 'the same wire text twice confirms nothing');
  assert.ok(pack.facts.every((f) => f.singleSource));
});

test('a wire story credited "(Reuters) -" on two sites counts once', async () => {
  const a = 'Oct 21 (Reuters) - Cloudflare said it was seeing early attacks emerging against PHP websites in Europe.';
  const b = 'LONDON, Oct 21 (Reuters) — Cloudflare said early attacks were emerging against PHP websites, while Europe took sites offline.';
  const { fetchPage } = pagesAt({ 'https://one.example.com/a': { text: a }, 'https://two.example.org/b': { text: b } });
  const pack = await buildFactPack(TOPIC, [ev('https://one.example.com/a', 'One'), ev('https://two.example.org/b', 'Two')], { fetchPage });
  assert.equal(pack.independentSources, 1);
});

test('links that fail go to doNotUse with the reason, and never into sources or facts', async () => {
  const { fetchPage } = pagesAt({
    'https://krebs.example/php': { text: KREBS, title: 'PHP flaws CVE-2026-109618' },
    'https://wiz.example/php': { text: WIZ },
    'https://nosuch.example/php2shell': { error: 'Could not resolve nosuch.example' },
    'https://slow.example/php': { error: 'Could not fetch slow.example: timed out after 10s' },
    'https://wall.example/php': { status: 401, ok: false, text: '' },
    'https://paywall.example/php': { status: 200, ok: false, blocked: true, text: 'Just a moment' },
    'https://home.example/2026/10/php2shell-cves': { finalUrl: 'https://home.example/', title: 'Home News', text: 'Welcome to Home News. PHP and CVE news every day.' },
    'https://soft404.example/php2shell': { title: 'Page not found | Soft News', text: 'Sorry, we could not find that page about PHP.' },
    'https://other.example/story': { title: 'Best phones of 2026', text: 'The best phones of 2026 have big batteries and bright screens.' },
    'https://empty.example/php': { title: 'PHP flaws', text: '   ' },
  });
  const bad = {
    'https://nosuch.example/php2shell': /could not load.*resolve/i,
    'https://slow.example/php': /could not load.*timed out/i,
    'https://wall.example/php': /401/,
    'https://paywall.example/php': /blocks automated reading/i,
    'https://home.example/2026/10/php2shell-cves': /home page/i,
    'https://soft404.example/php2shell': /not found/i,
    'https://other.example/story': /does not mention this story/i,
    'https://empty.example/php': /no readable text/i,
    'https://bad.example/404': /404/,
    'ftp://files.example/php.txt': /not a web link/i,
  };
  const evidence = [ev('https://krebs.example/php', 'Krebs on Security'), ev('https://wiz.example/php', 'Wiz'), ...Object.keys(bad).map((u, i) => ev(u, `Bad ${i}`))];
  const pack = await buildFactPack(TOPIC, evidence, { fetchPage });
  for (const [url, why] of Object.entries(bad)) {
    const entry = pack.doNotUse.find((d) => d.url === url);
    assert.ok(entry, `${url} is in doNotUse`);
    assert.match(entry.reason, why, `${url}: ${entry.reason}`);
    assert.ok(!pack.sources.some((s) => s.url === url), `${url} is not a source`);
    assert.ok(!pack.facts.some((f) => f.url === url || f.alsoIn.some((a) => a.url === url)), `${url} backs no fact`);
  }
  assert.equal(pack.sources.length, 2);
});

test('a page that answers with an odd final address is refused; the rest of the pack is still built', async () => {
  const { fetchPage } = pagesAt({
    'https://krebs.example/php': { text: KREBS },
    'https://wiz.example/php': { text: WIZ },
    'https://odd.example/php2shell': { text: KREBS, finalUrl: 'https://' },
    'https://rel.example/php2shell': { text: WIZ, finalUrl: '/php2shell' },
  });
  const evidence = [ev('https://krebs.example/php', 'Krebs on Security'), ev('https://wiz.example/php', 'Wiz'), ev('https://odd.example/php2shell', 'Odd'), ev('https://rel.example/php2shell#top', 'Rel')];
  const pack = await buildFactPack(TOPIC, evidence, { fetchPage });
  assert.match(pack.doNotUse.find((d) => d.url === 'https://odd.example/php2shell')?.reason ?? '', /address/i);
  assert.ok(pack.sources.some((s) => s.url === 'https://rel.example/php2shell'), 'a relative final address is read against the link');
  assert.ok(usableFacts(pack).length >= 1);
});

test('a page that is not the article it was cited as goes to doNotUse', async () => {
  const { fetchPage } = pagesAt({
    'https://krebs.example/php': { text: KREBS, title: 'Widespread PHP Flaw May Cause Many Site Outages Today' },
    'https://krebs.example/2026/10/ai-agents-php2shell-breach': { title: 'Krebs on Security', text: 'PHP news and CVE stories. Latest: patch Tuesday for Windows, a PHP flaw roundup.' },
  });
  const pack = await buildFactPack(TOPIC, [
    ev('https://krebs.example/php', 'Krebs on Security', { title: 'Widespread PHP Flaw May Cause Many Site Outages Today' }),
    ev('https://krebs.example/2026/10/ai-agents-php2shell-breach', 'Krebs on Security', { title: 'AI agents exploited PHP2Shell to breach over 100 websites' }),
  ], { fetchPage });
  const entry = pack.doNotUse.find((d) => d.url.endsWith('ai-agents-php2shell-breach'));
  assert.ok(entry);
  assert.match(entry.reason, /not the article it was cited as/i);
});

test('CVSS scores that differ between sources are flagged; the script says "critical" instead', async () => {
  const { fetchPage } = pagesAt({
    'https://php.example/advisory': { text: 'PHP 8.5.12 fixes CVE-2026-109618 and CVE-2026-109619, two critical vulnerabilities, both rated CVSS v4.0 9.2.' },
    'https://watch.example/blog': { text: 'We rate CVE-2026-109618 and CVE-2026-109619 a full 10.0 on CVSS, a critical PHP flaw fixed in 8.5.12.' },
  });
  const pack = await buildFactPack(TOPIC, [ev('https://php.example/advisory', 'PHP'), ev('https://watch.example/blog', 'watchTowr')], { fetchPage });
  const d = pack.numberDisagreements.find((x) => x.context === 'CVSS score');
  assert.ok(d, 'the CVSS disagreement is flagged');
  assert.deepEqual([...d.values].sort(), ['10.0', '9.2']);
  assert.match(d.useInstead, /critical/);
  assert.ok(d.bySource.some((b) => b.value === '9.2' && b.source === 'PHP'));
  const scored = pack.facts.filter((f) => /9\.2|10\.0/.test(f.quote));
  assert.ok(scored.length >= 1);
  for (const f of scored) {
    assert.equal(f.disputed, true);
    assert.match(f.sayInstead, /critical/);
  }
});

test('a percentage two sources give differently is flagged, with wording that drops the number', async () => {
  const { fetchPage } = pagesAt({
    'https://wiz.example/php': { text: 'PHP, the scripting language behind CVE-2026-109618, powers 70% of all websites in the world.' },
    'https://w3.example/php': { text: 'PHP is used by 69.2% of all the websites whose server-side programming language we know, despite CVE-2026-109618.' },
  });
  const pack = await buildFactPack(TOPIC, [ev('https://wiz.example/php', 'Wiz'), ev('https://w3.example/php', 'W3Techs')], { fetchPage });
  const d = pack.numberDisagreements.find((x) => x.values.includes('70%'));
  assert.ok(d, `flagged: ${JSON.stringify(pack.numberDisagreements)}`);
  assert.ok(d.values.includes('69.2%'));
  assert.match(d.useInstead, /most|zyaadatar/i);
});

test('every fact with a disputed number is marked, even one two sources confirm', async () => {
  const { fetchPage } = pagesAt({
    'https://wiz.example/php': { text: 'PHP, the scripting language behind CVE-2026-109618, powers 70% of all websites in the world.' },
    'https://krebs.example/php': { text: 'Nearly 70 percent of websites run PHP, the scripting language hit by CVE-2026-109618.' },
    'https://w3.example/php': { text: 'PHP is used by 69.2% of all the websites whose server-side programming language we know, despite CVE-2026-109618.' },
  });
  const pack = await buildFactPack(TOPIC, [ev('https://wiz.example/php', 'Wiz'), ev('https://krebs.example/php', 'Krebs on Security'), ev('https://w3.example/php', 'W3Techs')], { fetchPage });
  const seventy = pack.facts.filter((f) => /70(%| percent)/.test(f.quote));
  assert.ok(seventy.some((f) => f.usable), 'the 70% fact is confirmed by two sources');
  for (const f of seventy) {
    assert.equal(f.disputed, true, `disputed: ${f.quote}`);
    assert.ok(f.disputedValues.includes('70%'));
    assert.match(f.sayInstead, /most|zyaadatar/i);
  }
});

test('a source quoting another ("…," the Wiz researchers wrote) does not confirm it', async () => {
  const { fetchPage } = pagesAt({
    'https://wiz.example/php': { text: 'A vulnerability in core PHP reaches far beyond a single application and its plugins. Frontier AI models substantially reduced that barrier for every PHP attacker in 2026. CVE-2026-109618 hit PHP 5.4 and later.' },
    'https://krebs.example/php': { text: '“A vulnerability in core PHP reaches far beyond a single application and its plugins,” the Wiz researchers wrote. “Frontier AI models substantially reduced that barrier for every PHP attacker in 2026.” Krebs confirmed that CVE-2026-109618 affects every server on PHP 5.4 or newer.' },
  });
  const pack = await buildFactPack(TOPIC, [ev('https://wiz.example/php', 'Wiz'), ev('https://krebs.example/php', 'Krebs on Security')], { fetchPage });
  const usable = usableFacts(pack).map((f) => f.quote).join(' | ');
  assert.doesNotMatch(usable, /reaches far beyond/, 'a quote of Wiz that names Wiz is Wiz again, not a second source');
  assert.doesNotMatch(usable, /Frontier AI models/, 'the same words on another site are a quote or a copy');
  assert.match(usable, /CVE-2026-109618/, 'what Krebs says himself still counts');
});

test('a short headline or a reference-list line sharing the story\'s common words confirms nothing', async () => {
  const { fetchPage } = pagesAt({
    'https://wiki.example/php2shell': { text: '↑ "Critical Vulnerabilities in PHP (PHP2Shell)". Retrieved 21 October 2026. 1 2 3 "PHP: News Archive – 21 Oct 2026". Grand Theft Auto VI content leak 2026 ANCPI hack' },
    'https://krebs.example/php': { text: 'PHP released an emergency security update to fix two critical vulnerabilities in PHP that hit PHP2Shell sites in 2026, with a content leak.' },
  });
  const pack = await buildFactPack(TOPIC, [ev('https://wiki.example/php2shell', 'Wikipedia'), ev('https://krebs.example/php', 'Krebs on Security')], { fetchPage });
  assert.deepEqual(usableFacts(pack).map((f) => f.quote), []);
});

test('every fact carries its source name and date for the on-screen source card', async () => {
  const { fetchPage } = pagesAt({
    'https://krebs.example/php': { text: KREBS, published: '2026-10-21T14:00:00Z' },
    'https://wiz.example/php': { text: WIZ },
  });
  const pack = await buildFactPack(TOPIC, [ev('https://krebs.example/php', 'Krebs on Security'), ev('https://wiz.example/php', 'Wiz', { published_at: '2026-10-21T09:59:59Z' })], { fetchPage });
  assert.ok(pack.facts.length);
  for (const f of pack.facts) {
    assert.ok(f.source, 'source name');
    assert.ok(f.date, 'date');
    assert.match(f.card, /^(Krebs on Security|Wiz) · 21 Oct 2026$/);
  }
});

test('rejectReason: a reason for every response that cannot be used', () => {
  assert.match(rejectReason({ ok: false, status: 404 }), /404|not found/i);
  assert.match(rejectReason({ ok: false, status: 403 }), /403|blocked/i);
  assert.match(rejectReason({ ok: false, status: 401 }), /401/);
  assert.match(rejectReason({ ok: false, status: 200, blocked: true }), /blocks automated reading/i);
  assert.equal(rejectReason({ ok: true, status: 200 }), null);
});

// ─── The real PHP2Shell pages, as fetchPage returned them on 25 Oct 2026 ──────────────────────────────────

test('PHP2Shell, recorded: 3+ real sources, the 4 made-up links refused with their reasons', async () => {
  const pack = await buildFactPack(PHP2SHELL_TOPIC, ALL_EVIDENCE, { fetchPage: recordedFetch() });
  assert.ok(pack.independentSources >= 3, `independent sources: ${pack.independentSources}`);
  const reasons = Object.fromEntries(pack.doNotUse.map((d) => [d.url, d.reason]));
  assert.match(reasons['https://www.secucenter.org/n24888/black-october-2026-php2shell-cve-2026-109618-109619'], /resolve/i);
  assert.match(reasons['https://www.bleepingcomputer.com/news/security/php-issues-emergency-patches-for-critical-php2shell-rce-vulnerabilities/'], /404/);
  assert.match(reasons['https://www.wiz.io/blog/php2shell-rce-cve-2026-109618-cve-2026-109619'], /404/);
  assert.match(reasons['https://www.reuters.com/technology/cybersecurity/ai-agents-exploited-php2shell-breach-over-100-websites-2026-10/'], /401/);
  assert.equal(pack.doNotUse.length, 4, `only the made-up links are refused: ${JSON.stringify(pack.doNotUse)}`);
});

test('PHP2Shell, recorded: the confirmed facts are word for word on their pages and name 2+ independent sources', async () => {
  const pack = await buildFactPack(PHP2SHELL_TOPIC, ALL_EVIDENCE, { fetchPage: recordedFetch() });
  const textOf = recordedText();
  const usable = usableFacts(pack);
  assert.ok(usable.length >= 3, `usable facts: ${usable.map((f) => f.quote).join(' | ')}`);
  for (const f of usable) {
    assert.ok(saysWordForWord(textOf[f.url], f.quote), `on its page: ${f.quote}`);
    for (const a of f.alsoIn) assert.ok(saysWordForWord(textOf[a.url], a.quote), `also on its page: ${a.quote}`);
    assert.ok(f.sources >= 2);
    assert.ok(new Set([f.sourceId, ...f.alsoIn.map((a) => a.sourceId)]).size >= 2);
    assert.match(f.card, / · \d{1,2} [A-Z][a-z]{2} 2026$/);
  }
  assert.ok(usable.some((f) => /CVE-2026-109618/.test(f.quote) || /8\.5\.12/.test(f.quote)), 'the CVE / patched-version fact is confirmed');
  for (const f of usable) {
    assert.doesNotMatch(f.quote, /^↑|^(?:\d+\s+){2,}|\bRetrieved\b|:$/, `not a reference line or a heading: ${f.quote}`);
    for (const a of f.alsoIn) assert.ok(!/\bwiz\b/i.test(a.quote) || f.source !== 'Wiz', `a quote of Wiz does not confirm Wiz: ${a.quote}`);
  }
});

test('PHP2Shell, recorded: the CVSS scores disagree (9.2 vs 10.0), so the script says "critical"', async () => {
  const pack = await buildFactPack(PHP2SHELL_TOPIC, ALL_EVIDENCE, { fetchPage: recordedFetch() });
  const d = pack.numberDisagreements.find((x) => x.context === 'CVSS score');
  assert.ok(d);
  assert.ok(d.values.includes('9.2') && d.values.includes('10.0'), d.values.join(', '));
  assert.match(d.useInstead, /critical/);
});

test('PHP2Shell, recorded: "70%" (Wiz, Krebs, Wikipedia) vs "69.2%" (W3Techs) is flagged on every fact that says it', async () => {
  const pack = await buildFactPack(PHP2SHELL_TOPIC, ALL_EVIDENCE, { fetchPage: recordedFetch() });
  const seventy = pack.facts.filter((f) => /\b70(%| percent)/.test(f.quote));
  assert.ok(seventy.some((f) => f.usable), 'nearly 70% is confirmed');
  for (const f of seventy) {
    assert.equal(f.disputed, true, f.quote);
    assert.match(f.sayInstead, /most|zyaadatar/i);
  }
});
