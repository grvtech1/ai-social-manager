// Key and secret-file rules for scripts/ci-key-scan.mjs (W7.1). Pure functions, no I/O, so the tests can cover them.
// Shapes: the providers this app stores keys for (src/core/secrets.js, docs/CREDENTIALS.md) plus common cloud keys.
import { createHash } from 'node:crypto';

const END = '(?![A-Za-z0-9_-])'; // a key's last character may be "-" or "_", where \b would not match

export const KEY_SHAPES = [
  ['Anthropic key', new RegExp(`sk-ant-[A-Za-z0-9_-]{20,}`)],
  ['OpenAI key', new RegExp(`\\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}`)],
  ['OpenAI key (old form)', new RegExp(`\\bsk-[A-Za-z0-9]{48}${END}`)],
  ['Groq key', new RegExp(`\\bgsk_[A-Za-z0-9]{52}${END}`)],
  ['ElevenLabs key', new RegExp(`\\bsk_[a-f0-9]{48}${END}`)],
  ['Stripe live key', new RegExp(`\\b(?:sk|rk)_live_[A-Za-z0-9]{24,}`)],
  ['Hugging Face token', new RegExp(`\\bhf_[A-Za-z0-9]{34,}`)],
  ['Telegram bot token', new RegExp(`\\b\\d{8,10}:AA[A-Za-z0-9_-]{33}${END}`)],
  ['Google API key', new RegExp(`\\bAIza[0-9A-Za-z_-]{35}${END}`)],
  ['Google OAuth client secret', new RegExp(`\\bGOCSPX-[A-Za-z0-9_-]{28}${END}`)],
  ['Google OAuth access token', new RegExp(`\\bya29\\.[A-Za-z0-9_-]{20,}`)],
  ['Google OAuth refresh token', new RegExp(`\\b1//0[A-Za-z0-9_-]{30,}`)],
  ['AWS access key', new RegExp(`\\b(?:AKIA|ASIA)[0-9A-Z]{16}\\b`)],
  ['GitHub token', new RegExp(`\\bgh[pousr]_[A-Za-z0-9]{36,}\\b`)],
  ['GitHub fine-grained token', new RegExp(`\\bgithub_pat_[A-Za-z0-9_]{50,}\\b`)],
  ['Slack token', new RegExp(`\\bxox[abposr]-[A-Za-z0-9-]{10,}`)],
  ['Slack app token', new RegExp(`\\bxapp-[A-Za-z0-9-]{10,}`)],
  ['Meta access token', new RegExp(`\\bEAA[A-Za-z0-9]{100,}`)],
  ['Private key block', /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/],
];

const FORBIDDEN_PATHS = [
  /\.(?:db|sqlite|sqlite3)(?:-wal|-shm|-journal)?$/i,
  /(?:^|\/)\.env(?!\.example$|\.sample$)(?:\..+)?$/,
  /(?:^|\/)[^/]+\.env$/i,
  /(?:^|\/)id_(?:rsa|dsa|ecdsa|ed25519)$/,
  /\.(?:pem|p12|pfx|key|jks|keystore)$/i,
  /(?:^|\/)kaggle\.json$/,
  /(?:^|\/)\.keyfile$/, // the app's encryption key for stored secrets (src/core/secrets.js)
  /\.secret\.json$/, // the app's encrypted secrets, useless without .keyfile but never public
  /(?:^|\/)client_secret[^/]*\.json$/,
  /(?:^|\/)(?:credentials|token)\.json$/,
  /^data\/(?!\.keep$)/, // the live data folder (app.db, logs, media)
];

// Made-up keys that tests use on purpose to prove redaction works (checked by hand 14 Dec 2026: a DUMMY value, AWS's
// documented EXAMPLE key, alphabet/digit runs). The check is by exact value: any other key, in any file, is caught.
// Add a value: the sha256 of the matched text, with a note of the test file that uses it.
const FIXTURE_SHA256 = new Set([
  '5e8a6a8b9d10a937179bda8192ed390733120e7b5478608152094a09b4975ec8', // test/api-looks-states.test.js
  '50049e5462ec3a74980ec7d1e8bc3f45d8326363d25eaab2f9a4d8a23a071f1b', // test/compounding.test.js
  'e131f17ac2184c15d2222ab7262a9d8f43a25507c50e5115df5c77cbcd1faa0c', // test/content.test.js
  'c123349fa674f64900bcc98f093f656a5430b87b7586f8da37371a90ecfb3c48', // test/core.test.js
  '06a6e0d94d41ad892cefb2169795aa942a40d22fc7385e558498436e70d167fa', // test/freeze-log.test.js
  '1a5d44a2dca19669d72edf4c4f1c27c4c1ca4b4408fbb17f6ce4ad452d78ddb3', // test/screen-privacy.test.js, test/ci-key-scan.test.js
  'b45a6fb1f008cc85df16d48345d4ca97cb57788ab272f3dec504add438f18de2', // test/api-looks-states.test.js (sk-proj-abcd...)
  'af88388ecd5f3a086b9e18562210f6fe871f76d41e374441991940e5160b88ac', // test/automation.test.js (1234567890:...)
  '171db016a959ce87a992340952f1ac094ab8c8d2663581c46846526dc1a97170', // test/automation.test.js (Telegram's documented example token)
  '73d9064dfe5344ee45fd063b03ba6aa758b770163716f842870d06798718f48d', // test/automation.test.js (AIzaSyA-1234...)
  'ceaf49e60118728886f1ecbece95e7d584409ab1dfa64ed1864959d04f86ca0e', // test/core.test.js (ya29. with an xxxx run)
  '408aa469f571f6601994c6a45af6274ecc677af8739c8a54c070b79caf8e06a8', // test/screen-privacy.test.js (sk-proj-ABCD...)
  '32ae20e893ce4470b45354670631f03d829b4d5382478a2b6474317affcf4eb0', // test/screen-privacy.test.js (sk-proj-ABCD...)
  'd6bbc38075c13c0303f035a69626c6b05f585b2d8d8a8b8946a3678e591c199e', // test/screen-privacy.test.js (sk-proj-AbC123xyz456...)
]);

const isFixture = (value) => FIXTURE_SHA256.has(createHash('sha256').update(value).digest('hex'));

/** Lines holding a key-shaped value that is not a listed fixture: [{ line, name }]. Never returns the value. */
export function findKeys(text) {
  const hits = [];
  text.split(/\r?\n/).forEach((lineText, i) => {
    for (const [name, re] of KEY_SHAPES) {
      const all = new RegExp(re.source, 'g');
      if ([...lineText.matchAll(all)].some((m) => !isFixture(m[0]))) hits.push({ line: i + 1, name });
    }
  });
  return hits;
}

// A user folder carries a person's name: Users\<name> on a drive (slashes may be escaped), /Users/<name>, /home/<name>, the
// /c/Users/<name> of Git Bash and WSL, and Claude's c--Users-<name> form. Tests and docs use one of the made-up names, or a placeholder like <home>.
const USER_FOLDERS = [
  /[a-z]:[\\/]+users[\\/]+([a-z0-9_][a-z0-9._-]*)/gi,
  /(?<![a-z0-9._#-])\/(?:Users|home)\/([A-Za-z0-9_][A-Za-z0-9._-]*)/g,
  /(?<![a-z0-9._#-])(?:\/mnt|\/cygdrive)?\/[a-z]\/users\/([a-z0-9_][a-z0-9._-]*)/gi,
  /c--Users-([a-z0-9_]+)/gi,
];
const MADE_UP_USERS = new Set(['someone', 'sample', 'synthetic', 'user', 'asha', 'bob', 'me', 'you', 'a', 'u', 'x', 'runner', 'runneradmin', 'public', 'shared']);

/** Agent instructions that change only on the owner's word. Remove a line when its file is cleaned. */
export const USER_FOLDER_PENDING = new Set([
  'CLAUDE.md',
  '.claude/skills/ai-twin-video/SKILL.md',
  '.claude/skills/repo-architecture/SKILL.md',
  '.claude/skills/video-review/SKILL.md',
]);

const isRealUser = (name) => !MADE_UP_USERS.has(name.replace(/\.+$/, '').toLowerCase());

/** Lines holding the user folder of a real person: [{ line, name }]. Never returns the person's name. */
export function findUserFolders(text) {
  const hits = [];
  text.split(/\r?\n/).forEach((lineText, i) => {
    if (USER_FOLDERS.some((re) => [...lineText.matchAll(re)].some((m) => isRealUser(m[1])))) {
      hits.push({ line: i + 1, name: 'user folder of a real person' });
    }
  });
  return hits;
}

export function isForbiddenPath(p) {
  const posix = p.replace(/\\/g, '/');
  return FORBIDDEN_PATHS.some((re) => re.test(posix));
}

/** File bytes to text for scanning: UTF-16 by its byte-order mark, else UTF-8; null for binary (NUL bytes, no BOM). */
export function decodeForScan(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.subarray(2, 2 + ((buf.length - 2) & ~1))); // swap16 needs an even length
    swapped.swap16();
    return swapped.toString('utf16le');
  }
  return buf.includes(0) ? null : buf.toString('utf8');
}
