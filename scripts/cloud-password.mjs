// Generate an scrypt password hash (ASM_PASSWORD_HASH) for cloud deployments (zero external dependencies).
// Usage:
//   node scripts/cloud-password.mjs "your-strong-passphrase"
//   node scripts/cloud-password.mjs --random
//   node scripts/cloud-password.mjs --write data/cloud-password.hash
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { hashPassword } from '../src/web/cloud-auth.js';

function readPrompt(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
    rl.question(question, (ans) => { rl.close(); resolve(ans); });
  });
}

async function main() {
  const args = process.argv.slice(2);
  let outFile = null;
  let randomPass = false;
  let plain = null;

  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--random') randomPass = true;
    else if (a === '--write') {
      outFile = args[i + 1] ?? path.join('data', 'cloud-password.hash');
      i += 1;
    } else if (!a.startsWith('-')) {
      plain = a;
    }
  }

  if (randomPass && !plain) {
    plain = crypto.randomBytes(18).toString('base64url');
    process.stderr.write(`Generated password (save this now, shown once):\n${plain}\n\n`);
  } else if (!plain) {
    plain = (await readPrompt('Enter cloud dashboard password (min 12 chars recommended): ')).trim();
  }

  if (plain.length < 12) {
    process.stderr.write('Warning: using a passphrase shorter than 12 characters weakens internet-facing auth.\n');
  }
  const hash = hashPassword(plain);
  if (outFile) {
    const abs = path.resolve(outFile);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, `${hash}\n`, { mode: 0o600 });
    process.stdout.write(`Wrote password hash to ${abs}\n`);
    return;
  }
  process.stdout.write(`ASM_PASSWORD_HASH='${hash}'\n`);
}

main().catch((err) => {
  process.stderr.write(`${err.message}\n`);
  process.exit(1);
});
