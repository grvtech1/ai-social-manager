// Random 256-bit access code, never a human password. Only its verifier goes on the host.
import { createHash, randomBytes } from 'node:crypto';

if (!process.stdout.isTTY) {
  console.error('Use a private interactive terminal. Do not send the code to a log or a file.');
  process.exitCode = 1;
} else {
  const key = randomBytes(32).toString('base64url');
  console.log('Private sign-in code (keep in a password manager):', key);
  console.log('Server setting only: ASM_TRIAL_KEY_SHA256=' + createHash('sha256').update(key).digest('hex'));
}
