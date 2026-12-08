// Opt-in cloud hosting configuration. When ASM_PUBLIC_ORIGIN is unset, the server stays strictly localhost-only.
import fs from 'node:fs';
import path from 'node:path';

/** Parse and validate an HTTPS public origin (no path, query, fragment, or userinfo). */
export function parsePublicOrigin(raw, { envVar = 'ASM_PUBLIC_ORIGIN', allowHttpLocalhost = false } = {}) {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  let u;
  try {
    u = /[\s\\@\u0000-\u001f]/.test(value) ? null : new URL(value);
  } catch {
    u = null;
  }
  const isHttps = Boolean(u && u.protocol === 'https:');
  const isHttpLocal = Boolean(allowHttpLocalhost && u && u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost'));
  const plain = u
    && (isHttps || isHttpLocal)
    && !u.username
    && !u.password
    && !u.search
    && !u.hash
    && (u.pathname === '/' || u.pathname === '')
    && (isHttpLocal || (u.hostname.includes('.') && !u.hostname.endsWith('.')));
  if (!plain) {
    throw new Error(`${envVar} must be a plain https:// origin (for example https://studio.example.com), got "${value.slice(0, 80)}".`);
  }
  return {
    origin: u.origin,
    host: u.host.toLowerCase(),
    hostname: u.hostname.toLowerCase(),
    protocol: u.protocol,
  };
}

/** Validate optional Cloudflare Access settings (both team slug and audience tag are required together). */
export function parseCfAccessConfig(env = process.env) {
  const teamRaw = String(env.ASM_CF_ACCESS_TEAM ?? '').trim();
  const aud = String(env.ASM_CF_ACCESS_AUD ?? '').trim();
  if (!teamRaw && !aud) return null;
  if (!teamRaw || !aud) {
    throw new Error('ASM_CF_ACCESS_TEAM and ASM_CF_ACCESS_AUD must both be set when enabling Cloudflare Access JWT verification.');
  }
  // Accept either a team slug ("myteam") or full team host ("myteam.cloudflareaccess.com").
  const cleanTeam = teamRaw.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const domain = cleanTeam.includes('.') ? cleanTeam.toLowerCase() : `${cleanTeam.toLowerCase()}.cloudflareaccess.com`;
  if (!/^[a-z0-9.-]+\.cloudflareaccess\.com$/.test(domain)) {
    throw new Error(`Invalid ASM_CF_ACCESS_TEAM "${teamRaw}". Expected a Cloudflare Zero Trust team name or <team>.cloudflareaccess.com.`);
  }
  return Object.freeze({
    issuer: `https://${domain}`,
    certsUrl: `https://${domain}/cdn-cgi/access/certs`,
    aud,
  });
}

function readOptionalHashFile(dataDir) {
  if (!dataDir) return '';
  const file = path.join(dataDir, 'cloud-password.hash');
  try {
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
  } catch {
    return '';
  }
}

/**
 * Read cloud hosting configuration from environment variables (plus optional data/cloud-password.hash).
 * Fails closed at startup if cloud hosting or proxy trust is misconfigured or lacks an app password hash.
 */
export function readCloudConfig(env = process.env, { dataDir = null } = {}) {
  const allowHttpLocalhost = env.ASM_ALLOW_HTTP_CLOUD_TEST === '1';
  const publicInfo = parsePublicOrigin(env.ASM_PUBLIC_ORIGIN, { envVar: 'ASM_PUBLIC_ORIGIN', allowHttpLocalhost });
  const shareInfo = parsePublicOrigin(env.ASM_SHARE_PUBLIC_ORIGIN, { envVar: 'ASM_SHARE_PUBLIC_ORIGIN', allowHttpLocalhost });
  const trustProxy = ['1', 'true', 'yes'].includes(String(env.ASM_TRUST_PROXY ?? '').toLowerCase());
  const cfAccess = parseCfAccessConfig(env);
  const rawHash = String(env.ASM_PASSWORD_HASH ?? '').trim().replace(/^(['"])(.*)\1$/, '$2');
  const passwordHash = rawHash || readOptionalHashFile(dataDir);

  if (trustProxy && !publicInfo) {
    throw new Error('ASM_TRUST_PROXY=1 requires ASM_PUBLIC_ORIGIN to be set so forwarded Host/Origin checks fail closed.');
  }
  if (!publicInfo) {
    if (cfAccess) {
      throw new Error('ASM_CF_ACCESS_TEAM / ASM_CF_ACCESS_AUD require ASM_PUBLIC_ORIGIN to be set.');
    }
    return null;
  }
  if (!passwordHash) {
    throw new Error('Cloud mode (ASM_PUBLIC_ORIGIN) requires ASM_PASSWORD_HASH (generate one with: node scripts/cloud-password.mjs).');
  }
  return Object.freeze({
    publicOrigin: publicInfo.origin,
    host: publicInfo.host,
    hostname: publicInfo.hostname,
    trustProxy,
    passwordHash,
    shareOrigin: shareInfo?.origin ?? null,
    cfAccess,
  });
}
