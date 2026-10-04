// OAuth state + PKCE (S256) and account records.
import crypto from 'node:crypto';
import { conflict } from '../core/errors.js';
import { nowIso, parseJson, randomToken } from '../core/util.js';

export function pkcePair() {
  const verifier = randomToken(48);
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function createOAuthState(db, { platform, redirectUri, verifier = null, ttlMinutes = 10 }) {
  const state = randomToken(24);
  db.run('DELETE FROM oauth_states WHERE expires_at < ?', nowIso());
  db.run('INSERT INTO oauth_states (state, platform, verifier, redirect_uri, expires_at) VALUES (?, ?, ?, ?, ?)', state, platform, verifier, redirectUri, new Date(Date.now() + ttlMinutes * 60_000).toISOString());
  return state;
}

/** Single-use: the state row is deleted whether or not it is valid. */
export function consumeOAuthState(db, state, platform) {
  const row = db.get('SELECT * FROM oauth_states WHERE state = ?', String(state ?? ''));
  db.run('DELETE FROM oauth_states WHERE state = ?', String(state ?? ''));
  if (!row || row.platform !== platform || row.expires_at < nowIso()) throw conflict('This sign-in link expired or was already used', 'Start the connection again from Publishing.');
  return row;
}

export function getAccount(db, platform) {
  const row = db.get('SELECT * FROM accounts WHERE platform = ?', platform);
  return row ? { ...row, scopes: parseJson(row.scopes_json, []), details: parseJson(row.details_json, {}) } : { platform, status: 'disconnected', scopes: [], details: {} };
}

export function saveAccount(db, platform, fields) {
  const current = getAccount(db, platform);
  const next = { ...current, ...fields };
  db.run(
    `INSERT INTO accounts (platform, status, account_id, account_name, scopes_json, token_expires_at, connected_at, last_checked_at, last_error, details_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(platform) DO UPDATE SET status = excluded.status, account_id = excluded.account_id, account_name = excluded.account_name, scopes_json = excluded.scopes_json,
       token_expires_at = excluded.token_expires_at, connected_at = excluded.connected_at, last_checked_at = excluded.last_checked_at, last_error = excluded.last_error, details_json = excluded.details_json`,
    platform, next.status, next.account_id ?? null, next.account_name ?? null, JSON.stringify(next.scopes ?? []), next.token_expires_at ?? null, next.connected_at ?? null,
    nowIso(), next.last_error ?? null, JSON.stringify(next.details ?? {})
  );
  return getAccount(db, platform);
}
