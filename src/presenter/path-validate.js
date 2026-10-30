// Shared path-validation helpers for presenter features (animated, lipsync).
// Pure functions — no side effects beyond throwing AppError.
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../core/errors.js';

/**
 * Returns true when `p` resolves to a UNC path under Windows path semantics.
 * Uses path.win32.resolve so mixed-slash forms like //server/share are also caught.
 *
 * @param {string} p
 * @returns {boolean}
 */
export function isUncPath(p) {
  return typeof p === 'string' && path.win32.resolve(p).startsWith('\\\\');
}

/**
 * Validate that `p` is a non-empty, non-UNC, absolute path that exists as a file.
 * Returns false (no error) when `p` is an empty string — feature off, neutral.
 * Throws AppError when `p` is non-empty but invalid.
 *
 * @param {string} p        Path to validate
 * @param {string} label    Human-readable label used in error messages (e.g. 'Rhubarb executable')
 * @returns {boolean}       true = valid, false = empty (feature off)
 */
const PATH_HINT = 'data\\local-tools.json mein set karo';

export function validatePresenterFilePath(p, label) {
  if (p === '') return false;
  if (isUncPath(p)) {
    throw new AppError(
      'animated_presenter_config',
      `${label} must not be a UNC path: ${path.basename(p)} — ${PATH_HINT}`,
      { status: 412 },
    );
  }
  if (!path.isAbsolute(p)) {
    throw new AppError(
      'animated_presenter_config',
      `${label} must be an absolute path, got: ${path.basename(p)} — ${PATH_HINT}`,
      { status: 412 },
    );
  }
  if (!fs.existsSync(p)) {
    throw new AppError(
      'animated_presenter_config',
      `${label} not found: ${path.basename(p)} — ${PATH_HINT}`,
      { status: 412 },
    );
  }
  if (!fs.statSync(p).isFile()) {
    throw new AppError(
      'animated_presenter_config',
      `${label} is not a file: ${path.basename(p)} — ${PATH_HINT}`,
      { status: 412 },
    );
  }
  return true;
}
