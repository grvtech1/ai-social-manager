// Central paths and process-level configuration. User-editable settings live in the
// database (see core/settings.js); this file only holds what must be known at boot.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const ROOT = path.resolve(here, '..');
export const DATA_DIR = process.env.ASM_DATA_DIR
  ? path.resolve(process.env.ASM_DATA_DIR)
  : path.join(ROOT, 'data');

export const paths = Object.freeze({
  root: ROOT,
  data: DATA_DIR,
  db: path.join(DATA_DIR, 'app.db'),
  media: path.join(DATA_DIR, 'media'),
  uploads: path.join(DATA_DIR, 'uploads'),
  exports: path.join(DATA_DIR, 'exports'),
  backups: path.join(DATA_DIR, 'backups'),
  logs: path.join(DATA_DIR, 'logs'),
  secrets: path.join(DATA_DIR, 'secrets'),
  tmp: path.join(DATA_DIR, 'tmp'),
  // Large downloaded models can live outside the data folder (shared by tests and copies).
  models: process.env.ASM_MODELS_DIR ? path.resolve(process.env.ASM_MODELS_DIR) : path.join(DATA_DIR, 'models'),
  pidFile: path.join(DATA_DIR, 'app.pid'),
  restoreMarker: path.join(DATA_DIR, 'restore-pending.json'),
  // R4-V2 F1: ASM_PUBLIC_DIR lets a test start the server on a small copy of public/ (default unchanged).
  public: process.env.ASM_PUBLIC_DIR ? path.resolve(process.env.ASM_PUBLIC_DIR) : path.join(ROOT, 'public'),
  config: path.join(ROOT, 'config'),
  fonts: path.join(ROOT, 'assets', 'fonts'),
});

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

export const HOST = process.env.ASM_HOST || '127.0.0.1';
export const PORT = Number.parseInt(process.env.ASM_PORT || '8787', 10);
// Share-only listener for Instagram's optional video_url mode (never the dashboard).
export const SHARE_PORT = Number.parseInt(process.env.ASM_SHARE_PORT || String(PORT + 1), 10);

export function assertLoopbackHost(host = HOST, { allowNonLoopback = false } = {}) {
  if (!LOOPBACK.has(host) && !allowNonLoopback) {
    throw new Error(
      `Refusing to bind to "${host}". The dashboard is bound to localhost only; ` +
        'exposing it would expose account connections and publishing controls. Set ASM_PUBLIC_ORIGIN and ASM_PASSWORD_HASH for cloud mode.'
    );
  }
}

export function ensureDataDirs() {
  for (const dir of [paths.data, paths.media, paths.uploads, paths.exports, paths.backups, paths.logs, paths.secrets, paths.tmp]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function readJsonConfig(name) {
  const file = path.join(paths.config, name);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
