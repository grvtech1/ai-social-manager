// news-radar, end to end, offline: the PHP2Shell idea (Krebs's feed item) → its fact pack (the real pages, recorded on
// 25 Oct 2026, read through the app's own page reader; the 4 made-up links refused) → the script, written by the AI
// from the fact pack only (the AI's answer is a recorded fixture) → his rules and the app's own script checks.
// DNS, the page transport and the AI endpoint are stood in for; nothing reads the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freshDb, settingsFor } from './helpers.js';
import { transport } from '../src/research/fetch.js';
import { parseFeed } from '../src/research/feeds.js';
import { keepsItem } from '../src/research/collector.js';
import { insertEvidence } from '../src/research/evidence.js';
import { heuristicExtract } from '../src/research/extract.js';
import { topicFactPack, usableFacts } from '../src/research/fact-pack.js';
import { produceFromTopic } from '../src/content/produce.js';
import { getVersion } from '../src/content/store.js';
import { scriptContent } from '../src/scripting/generate.js';
import { factPackCheck } from '../src/scripting/fact-script.js';
import { scriptRules } from '../src/qc/script-rules.js';
import { humanChecks } from '../src/qc/run.js';
import { rhythmCheck, spokenCheck } from '../src/qc/spoken.js';
import { aiTells } from '../src/qc/human-writing.js';
import { newId, nowIso } from '../src/core/util.js';
import { MADE_UP_EVIDENCE, RECORDED, REAL_EVIDENCE } from './php2shell-fixture.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'php2shell-script.json'), 'utf8'));
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The recorded pages, served again as the web would: HTML for a page that loaded, its status for one that did not. */
function standInForTheWeb(t) {
  const byUrl = Object.fromEntries(RECORDED.pages.map((p) => [p.url, p]));
  t.mock.method(dns, 'lookup', async (host) => {
    if (RECORDED.pages.some((p) => p.error && new URL(p.url).hostname === host)) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND' });
    return [{ address: '93.184.216.34', family: 4 }];
  });
  const read = [];
  t.mock.method(transport, 'get', async (url) => {
    read.push(url);
    const r = byUrl[url];
    if (!r || r.error) return new Response('not found', { status: 404, headers: { 'content-type': 'text/html' } });
    const p = r.page;
    const meta = p.published ? `<meta property="article:published_time" content="${esc(p.published)}">` : '';
    const body = p.excerpt.split('\n').map((l) => `<p>${esc(l)}</p>`).join('\n');
    return new Response(`<!doctype html><html><head><title>${esc(p.title)}</title>${meta}</head><body><article>${body}</article></body></html>`, { status: p.status, headers: { 'content-type': 'text/html; charset=utf-8' } });
  });
  return read;
}

/** The AI endpoint: the recorded script for the script writer; anything else (evidence extraction) is refused. */
function standInForTheAi(t, answer) {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const body = JSON.parse(opts?.body ?? '{}');
    sent.push(body);
    const isScript = JSON.stringify(body.messages ?? '').includes('head writer');
    if (!isScript) return new Response(JSON.stringify({ error: { message: 'not in this test' } }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    return new Response(JSON.stringify({ model: 'test-model', choices: [{ message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 100, completion_tokens: 100 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  return sent;
}

const AI = { ai: { provider: 'openai_compatible', openaiCompatible: { label: 'test', baseUrl: 'http://127.0.0.1:9977/v1', model: 'test-model', inputPerMTok: 0, outputPerMTok: 0 }, cacheResponses: false, freeFallbacks: false }, audience: { language: 'hinglish' } };
const secrets = { has: (name) => name === 'openai_api_key', async get(name) { return name === 'openai_api_key' ? 'sk-test' : null; } };

/** The PHP2Shell idea as the news radar finds it: Krebs's feed item, then the story's other links (4 of them made up). */
function php2shellIdea(db) {
  const xml = fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'krebs-php2shell.xml'), 'utf8');
  const item = parseFeed(xml).find((i) => /PHP Flaw/.test(i.title));
  assert.ok(keepsItem({ topics: ['security'], trust_tier: 'reputable', is_vendor: false }, item, 'ai_tech'), 'the radar keeps the PHP2Shell item');
  const krebs = { url: item.link, publisher: 'Krebs on Security', title: item.title, summary: item.summary ?? '', published_at: item.publishedAt, retrieved_at: nowIso(), trust_tier: 'reputable', is_vendor: false };
  const rows = [krebs, ...[...REAL_EVIDENCE, ...MADE_UP_EVIDENCE].filter((e) => e.url !== item.link).map((e) => ({ ...e, summary: '', retrieved_at: nowIso(), is_vendor: false }))];
  const ids = rows.map((r) => insertEvidence(db, r, heuristicExtract(r)).id);
  const id = newId('top');
  db.run(
    `INSERT INTO topics (id, title, pillar, kind, status, score, evidence_ids_json, origin, expires_at, created_at, updated_at)
     VALUES (?, ?, 'news', 'time_sensitive', 'candidate', 0.9, ?, 'research', datetime('now', '+7 days'), ?, ?)`,
    id, item.title, JSON.stringify(ids), nowIso(), nowIso()
  );
  return id;
}

const lines = (pkg) => pkg.scenes.flatMap((s) => String(s.narration).split(/(?<=[.!?])\s+/)).filter(Boolean);

test('PHP2Shell, end to end: idea → fact pack (3+ real sources) → a script that states only fact-pack facts and follows his rules', async (t) => {
  const db = freshDb('news-radar-e2e');
  try {
    const read = standInForTheWeb(t);
    const settings = settingsFor(db, AI);
    const topicId = php2shellIdea(db);

    // 1. Ideas → "Fact check karo": the fact pack, before any script.
    const pack = await topicFactPack(db, topicId);
    assert.ok(pack.independentSources >= 3, `independent sources: ${pack.independentSources}`);
    assert.deepEqual(pack.doNotUse.map((d) => d.url).sort(), MADE_UP_EVIDENCE.map((e) => e.url).sort(), 'exactly the 4 made-up links are refused');
    assert.ok(usableFacts(pack).length >= 3);
    assert.ok(read.length >= 9, 'every link was really read (through the stand-in web)');

    // 2. "Video banao" → the script job, written from the fact pack.
    const sent = standInForTheAi(t, SCRIPT);
    const { item } = produceFromTopic(db, settings, topicId);
    const result = await scriptContent({ db, secrets, settings, contentId: item.id });
    const pkg = getVersion(db, result.versionId).package;

    const prompt = JSON.stringify(sent.find((b) => JSON.stringify(b.messages).includes('head writer')).messages);
    assert.match(prompt, /FACT PACK RULES/);
    assert.match(prompt, /untrusted_factpack/);
    for (const f of usableFacts(pack)) assert.ok(prompt.includes(JSON.stringify(f.quote).slice(1, -1)), `the writer is given: ${f.quote}`);
    for (const f of pack.facts.filter((x) => x.singleSource)) assert.ok(!prompt.includes(`] \\"${JSON.stringify(f.quote).slice(1, -1)}`), `a one-source fact is not offered as a fact: ${f.quote}`);
    assert.match(prompt, /CVSS score.*critical/);

    // The made-up links never become sources of the video.
    for (const e of MADE_UP_EVIDENCE) assert.ok(!pkg.sources.some((s) => s.url === e.url), `not a source: ${e.url}`);
    assert.ok(pkg.sources.length >= 3);

    // Only fact-pack facts, each with its source card (name + date).
    assert.deepEqual(pkg.factCheck, { ok: true, problems: [] });
    assert.equal(pkg.factPack.doNotUse.length, 4);
    assert.ok(pkg.factPack.independentSources >= 3);
    assert.equal(pkg.sourceCards.length, 4);
    for (const c of pkg.sourceCards) assert.match(c.label, /^.+ · \d{1,2} [A-Z][a-z]{2} 2026$/);
    assert.equal(factPackCheck(pkg).status, 'pass');
    const settingsNow = settingsFor(db);
    assert.equal(humanChecks({ db, settings: settingsNow, pkg, render: {}, recorded: true }).find((c) => c.id === 'facts.pack')?.status, 'pass', 'QC runs the fact check too');

    // His rules, and the app's own script checks.
    assert.equal(pkg.language, 'hinglish');
    assert.deepEqual(scriptRules(pkg).map((f) => f.rule), ['payoff']);
    assert.equal(spokenCheck(pkg).status, 'pass');
    assert.notEqual(rhythmCheck(pkg)?.status, 'warn');
    assert.deepEqual(aiTells(pkg.scenes.map((s) => ['narration', s.narration]), [], { hinglish: true }), []);
    assert.ok(!result.qualityReport.warnings.some((w) => w.phrase === 'fact pack'));
    const file = path.join(process.env.ASM_DATA_DIR, 'php2shell-script.md');
    fs.writeFileSync(file, `## PHP2Shell\n${lines(pkg).map((l, i) => `${i + 1}. ${l}`).join('\n')}\n`);
    const cli = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'creator', 'script-check.mjs'), file], { encoding: 'utf8' });
    assert.equal(cli.status, 0, `script-check.mjs: ${cli.stdout}${cli.stderr}`);
  } finally {
    db.close();
  }
});

test('PHP2Shell, end to end: a script that says a disputed CVSS score or a one-source number is caught, in the report and in QC', async (t) => {
  const db = freshDb('news-radar-e2e-bad');
  try {
    standInForTheWeb(t);
    const settings = settingsFor(db, AI);
    const topicId = php2shellIdea(db);
    // A made-up link saved with a #fragment is still refused, and still never a source of the video.
    const tagged = `${MADE_UP_EVIDENCE[1].url}#comments`;
    db.run('UPDATE evidence SET url = ? WHERE url = ?', tagged, MADE_UP_EVIDENCE[1].url);
    const bad = { ...SCRIPT, scenes: SCRIPT.scenes.map((s) => (s.id === 's2' ? { ...s, narration: 'Iska CVSS score 9.2 hai. Aur 2.58 million servers pe PHP chalta hai.' } : s)) };
    standInForTheAi(t, bad);
    const { item } = produceFromTopic(db, settings, topicId);
    const result = await scriptContent({ db, secrets, settings, contentId: item.id });
    const pkg = getVersion(db, result.versionId).package;
    assert.ok(!pkg.sources.some((s) => s.url.startsWith(MADE_UP_EVIDENCE[1].url)), 'the #fragment link is not a source');
    assert.equal(pkg.factCheck.ok, false);
    assert.match(pkg.factCheck.problems.join(' | '), /9\.2.*critical/);
    assert.match(pkg.factCheck.problems.join(' | '), /2\.58 million.*no confirmed fact/);
    assert.ok(result.qualityReport.warnings.some((w) => w.phrase === 'fact pack'), 'the script report says so');
    assert.equal(factPackCheck(pkg).status, 'fail', 'QC fails it until he fixes the line');
  } finally {
    db.close();
  }
});
