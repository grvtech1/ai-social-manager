// ASM_OFFLINE=1: the research transport refuses every request before any DNS lookup or connection (4 Dec 2026).
// The API tests start the real server, whose start-up research.run fetched live feeds (20 s timeout each): on a slow
// network it held the one worker past the tests' 90 s wait, and no test may touch the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pinnedGet, safeFetch } from '../src/research/fetch.js';

test('ASM_OFFLINE=1: pinnedGet refuses at once with code "offline" (no lookup, no socket)', async () => {
  const before = process.env.ASM_OFFLINE;
  process.env.ASM_OFFLINE = '1';
  try {
    const t0 = Date.now();
    await assert.rejects(pinnedGet('https://example.com/'), (err) => err.code === 'offline');
    await assert.rejects(safeFetch('https://example.com/'), (err) => err.code === 'offline');
    assert.ok(Date.now() - t0 < 1000, 'refused without waiting on the network');
  } finally {
    if (before === undefined) delete process.env.ASM_OFFLINE; else process.env.ASM_OFFLINE = before;
  }
});

test('the API test server runs with ASM_OFFLINE=1', () => {
  const src = fs.readFileSync(new URL('./api.test.js', import.meta.url), 'utf8');
  assert.match(src, /spawn\(process\.execPath, \['--disable-warning=ExperimentalWarning', 'src\/server\.js'\][^\n]*ASM_OFFLINE: '1'/);
});
