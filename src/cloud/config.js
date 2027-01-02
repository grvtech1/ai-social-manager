// Cloud is a different process. A platform port, proxy header or laptop setting
// must never switch a running server between trust boundaries.
export function startMode(env) {
  if (!env.ASM_CLOUD_MODE && (env.ASM_TRIAL_KEY_SHA256 || env.ASM_PUBLIC_ORIGIN || env.ASM_WORKER_SHA256)) {
    throw new Error('Cloud settings require ASM_CLOUD_MODE=trial.');
  }
  const mode = env.ASM_CLOUD_MODE || 'local';
  if (!['local', 'trial'].includes(mode)) throw new Error('Set ASM_CLOUD_MODE to local or trial.');
  return mode;
}

export function trialConfig(env) {
  if (startMode(env) !== 'trial') throw new Error('The trial requires ASM_CLOUD_MODE=trial.');
  if (!/^[1-9]\d{0,4}$/.test(env.PORT) || Number(env.PORT) > 65535) {
    throw new Error('Trial needs the platform PORT (1 to 65535).');
  }
  const origin = env.ASM_PUBLIC_ORIGIN;
  const name = URL.parse(origin);
  // One canonical HTTPS DNS origin on 443. Never infer it from request headers.
  if (!name || name.protocol !== 'https:' || name.origin !== origin || name.port ||
      name.hostname.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(name.hostname) ||
      name.hostname.endsWith('.localhost')) {
    throw new Error('Set ASM_PUBLIC_ORIGIN to the exact https:// domain without a trailing slash.');
  }
  const hash = env.ASM_TRIAL_KEY_SHA256;
  if (!/^[a-f0-9]{64}$/.test(hash)) {
    throw new Error('Set ASM_TRIAL_KEY_SHA256 using node scripts/cloud-trial-key.mjs.');
  }
  const workerHash = env.ASM_WORKER_SHA256;
  if (workerHash !== undefined && (!/^[a-f0-9]{64}$/.test(workerHash) || workerHash === hash))
    throw new Error('ASM_WORKER_SHA256 must be a separate worker verifier.');
  return Object.freeze({ host: '0.0.0.0', port: Number(env.PORT), origin, domain: name.hostname, hash, workerHash });
}
