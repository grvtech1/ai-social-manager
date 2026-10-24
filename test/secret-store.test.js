// The secret store: a value round-trips through Windows DPAPI, and it never appears in the
// PowerShell script text. Windows logs script text that looks suspicious (anything with
// FromBase64String) to the PowerShell event log whatever the logging policy; a value inside the
// script would sit there in the clear.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import './helpers.js';
import { paths, ensureDataDirs } from '../src/config.js';
import { createSecretStore } from '../src/core/secrets.js';
import { runPowerShell } from '../src/core/powershell.js';

const windows = process.platform === 'win32';
const VALUE = 'sk-test-Not-A-Real-Key-ñ-₹-0123456789';

function tempDir(name) {
  ensureDataDirs();
  return fs.mkdtempSync(path.join(paths.data, `${name}-`));
}

test('PowerShell runs a fixed script and receives data on stdin', { skip: !windows && 'Windows only', timeout: 60_000 }, async () => {
  const out = await runPowerShell('[Console]::Out.Write([Console]::In.ReadToEnd().Trim().Length)', { input: 'abcdef' });
  assert.equal(out, '6');
  assert.equal(await runPowerShell("[Console]::Out.Write('plain')"), 'plain', 'a script without input still runs');
});

test('a secret round-trips through DPAPI and is never part of the script text', { skip: !windows && 'Windows only', timeout: 120_000 }, async () => {
  const dir = tempDir('secrets');
  const calls = [];
  const run = (script, opts) => {
    calls.push({ script, opts });
    return runPowerShell(script, opts);
  };
  const store = createSecretStore({ dir, run });
  await store.set('pexels_api_key', VALUE);
  const b64 = Buffer.from(VALUE, 'utf8').toString('base64');
  assert.equal(calls.length, 1);
  assert.ok(!calls[0].script.includes(b64) && !calls[0].script.includes(VALUE), 'the value is not in the script');
  assert.equal(calls[0].opts.input, b64, 'the value travels as stdin data');
  const onDisk = fs.readFileSync(path.join(dir, 'pexels_api_key.secret.json'), 'utf8');
  assert.ok(!onDisk.includes(VALUE) && !onDisk.includes(b64), 'the file holds only the encrypted value');
  // A fresh store (nothing cached) decrypts it.
  const again = createSecretStore({ dir, run });
  assert.equal(await again.get('pexels_api_key'), VALUE);
  assert.ok(!calls[1].script.includes(JSON.parse(onDisk).data), 'the encrypted blob is stdin data too');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('only known secret names are accepted', () => {
  const store = createSecretStore({ dir: tempDir('secrets-names'), platform: 'linux', log: { warn() {}, info() {} } });
  assert.throws(() => store.has('constructor'), /Unknown secret/);
  assert.throws(() => store.has('__proto__'), /Unknown secret/);
  assert.equal(store.has('pexels_api_key'), false);
});

test('a slow Windows (PowerShell timeout) retries; a value this account cannot unlock says "save it again"', { skip: !windows && 'Windows only' }, async () => {
  const dir = tempDir('secrets-dpapi-fail');
  const failWith = (code, message) => createSecretStore({ dir, run: async () => { throw Object.assign(new Error(message), { code }); } });
  await assert.rejects(failWith('powershell_timeout', 'PowerShell did not finish in time').set('pexels_api_key', VALUE), (err) => {
    assert.equal(err.code, 'secret_store_failed');
    return err.retryable === true;
  });
  await assert.rejects(failWith('powershell_failed', 'PowerShell failed (exit 1): CryptographicException: Key not valid for use in specified state.').set('pexels_api_key', VALUE), (err) => {
    assert.equal(err.retryable, false);
    assert.match(err.hint, /Save this key again/);
    assert.doesNotMatch(err.message, /Cryptographic|Key not valid/, "PowerShell's words never reach the message");
    return true;
  });
  fs.rmSync(dir, { recursive: true, force: true });
});
