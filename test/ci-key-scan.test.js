import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findKeys, isForbiddenPath, decodeForScan, findUserFolders, USER_FOLDER_PENDING } from '../scripts/ci-key-scan-lib.mjs';

// Fake keys are built from parts so this file never holds a full key shape itself.
const fake = {
  anthropic: 'sk-' + 'ant-api03-' + 'a'.repeat(40),
  openaiProject: 'sk-' + 'proj-' + 'b'.repeat(40),
  openaiOld: 'sk-' + 'C'.repeat(48),
  groq: 'gsk' + '_' + 'd'.repeat(52),
  elevenlabs: 'sk' + '_' + 'e'.repeat(48),
  stripe: 'sk' + '_live_' + 'F'.repeat(24),
  huggingface: 'hf' + '_' + 'g'.repeat(34),
  telegram: '123456789' + ':AA' + 'h'.repeat(33),
  google: 'AIza' + 'i'.repeat(35),
  googleDashEnd: 'AIza' + 'j'.repeat(34) + '-',
  googleClientSecret: 'GOCSPX' + '-' + 'k'.repeat(28),
  googleAccess: 'ya29' + '.' + 'l'.repeat(30),
  googleRefresh: '1//0' + 'm'.repeat(40),
  aws: 'AKIA' + 'ABCDEFGHIJKLMNOP',
  awsTemporary: 'ASIA' + 'ABCDEFGHIJKLMNOP',
  github: 'ghp_' + 'n'.repeat(36),
  githubFine: 'github_pat_' + 'o'.repeat(60),
  slack: 'xoxb-' + '1234567890-abcdefghij',
  slackApp: 'xapp-' + '1-A0123456789-abcdef',
  meta: 'EAA' + 'p'.repeat(120),
  pem: '-----BEGIN ' + 'RSA PRIVATE KEY-----',
  pemPlain: '-----BEGIN ' + 'PRIVATE KEY-----',
  pgp: '-----BEGIN ' + 'PGP PRIVATE KEY BLOCK-----',
};

test('findKeys flags each key shape the app stores, with its line number', () => {
  for (const [name, value] of Object.entries(fake)) {
    const hits = findKeys(`first line\nconst k = "${value}";\n`);
    assert.ok(hits.length >= 1, `${name} should be found`);
    assert.ok(hits.every((h) => h.line === 2), `${name} line`);
  }
});

test('findKeys never echoes the secret itself', () => {
  const [hit] = findKeys(`x = "${fake.anthropic}"`);
  assert.ok(!JSON.stringify(hit).includes(fake.anthropic));
});

test('findKeys ignores placeholders and ordinary text', () => {
  const text = [
    'ANTHROPIC_API_KEY=sk-ant-...',
    'ANTHROPIC_API_KEY=<your key>',
    'OPENAI_API_KEY=sk-proj-...',
    'const AKIA = 1; // AKIA prefix explained',
    'ghp_ tokens start like this',
    'EAA tokens from Meta are long',
    'time 12:34 and port 127.0.0.1:8787',
    'the ElevenLabs key starts with sk_',
  ].join('\n');
  assert.deepEqual(findKeys(text), []);
});

test('a listed test fixture passes, but one changed character is caught', () => {
  assert.deepEqual(findKeys('k = ' + 'AKIA' + 'IOSFODNN7EXAMPLE'), []);
  assert.equal(findKeys('k = ' + 'AKIA' + 'IOSFODNN7EXAMPLF').length, 1);
  assert.equal(findKeys('AKIA' + 'IOSFODNN7EXAMPLE ' + fake.aws).length, 1, 'a real key next to a fixture');
});

test('isForbiddenPath blocks databases, env, key and the app\'s own secret files; allows examples', () => {
  const blocked = ['data/app.db', 'x/y.sqlite', 'a.DB', 'a.db-wal', '.env', 'sub/.env.local', '.env.example.bak', 'prod.env',
    'keys/id_rsa', 'c.pem', 'd.p12', 'e.jks', 'kaggle.json', '.keyfile', 'data/.keyfile', 'youtube.secret.json',
    'client_secret_123.apps.googleusercontent.com.json', 'credentials.json', 'auth/token.json', 'data/logs/x.jsonl', 'sub\\.env'];
  for (const p of blocked) assert.equal(isForbiddenPath(p), true, p);
  const allowed = ['.env.example', '.env.sample', 'src/db.js', 'test/fixtures/data.json', 'docs/env.md', 'package.json',
    'data/.keep', 'src/core/secrets.js', 'test/data/x.json'];
  for (const p of allowed) assert.equal(isForbiddenPath(p), false, p);
});

test('decodeForScan reads UTF-16 files (PowerShell output) and skips real binaries', () => {
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`key ${fake.anthropic}`, 'utf16le')]);
  assert.equal(findKeys(decodeForScan(le)).length, 1, 'UTF-16 LE');
  const be = Buffer.from(le.subarray(2));
  be.swap16();
  assert.equal(findKeys(decodeForScan(Buffer.concat([Buffer.from([0xfe, 0xff]), be]))).length, 1, 'UTF-16 BE');
  assert.equal(decodeForScan(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01])), null, 'binary');
  assert.equal(decodeForScan(Buffer.from('plain text', 'utf8')), 'plain text');
});

// The person is filled in from a variable so this file never holds a real-looking user folder itself.
const who = 'ravi';

test('findUserFolders flags a real person\'s user folder in every shape, without repeating the name', () => {
  const shapes = [`C:\\Users\\${who}\\a.txt`, `C:\\\\Users\\\\${who}\\\\a.txt`, `c:/users/${who}`, `file:///C:/Users/${who}/a.js`,
    `open /Users/${who}/x`, `file:///home/${who}/f.txt`, `.claude/projects/c--Users-${who}-Documents`, `D:\\Users\\${who} Kumar\\x`,
    `cd /c/Users/${who}/x`, `/mnt/c/Users/${who}`, `/cygdrive/d/users/${who}/x`, `projects/C--Users-${who}-Documents`];
  for (const s of shapes) assert.deepEqual(findUserFolders(`ok\n${s}`), [{ line: 2, name: 'user folder of a real person' }], s);
});

test('findUserFolders allows made-up names, placeholders and web paths', () => {
  const fine = ['C:\\Users\\someone\\a.txt', 'C:/Users/x/y', '/Users/me/exports', '/home/someone/f.txt', 'C:/Users/someone.', 'C:\\Users\\<name>\\x',
    '<home>/Documents', 'C:/Users/...', `C:/Users/\${user}`, 'https://example.com/home/feed', '#/home/abc?shot=1', 'GET /api/users/42',
    '/c/Users/someone/x', 'C:/Users/Public/Desktop', '/Users/Shared/x', 'GET /api/c/users/abc'];
  assert.deepEqual(findUserFolders(fine.join('\n')), []);
});

test('only the agent instructions that wait for the owner are left out of the user folder check', () => {
  assert.deepEqual([...USER_FOLDER_PENDING].filter((p) => p !== 'CLAUDE.md' && !p.startsWith('.claude/skills/')), []);
});

test('the script really scans this repo and says how many files it read', () => {
  const script = fileURLToPath(new URL('../scripts/ci-key-scan.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const n = Number(/ci-key-scan: (\d+) tracked files/.exec(r.stdout)?.[1]);
  assert.ok(n > 100, `scanned ${n} files`);
});
