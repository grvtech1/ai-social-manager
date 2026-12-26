// Typed errors. `code` is stable and shown in the UI; `hint` tells the user what to do next.
export class AppError extends Error {
  constructor(code, message, { status = 400, hint = null, details = null, retryable = false } = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.hint = hint;
    this.details = details;
    this.retryable = retryable;
  }
}

export const notFound = (what) => new AppError('not_found', `${what} not found`, { status: 404 });

export const invalid = (message, details = null) =>
  new AppError('validation_failed', message, { status: 422, details });

export const conflict = (message, hint = null) => new AppError('conflict', message, { status: 409, hint });

export class BudgetExceededError extends AppError {
  constructor(message, hint) {
    super('budget_exceeded', message, { status: 402, hint, retryable: false });
    this.name = 'BudgetExceededError';
  }
}

export class MissingRequirementError extends AppError {
  constructor(message, hint) {
    super('missing_requirement', message, { status: 412, hint, retryable: false });
    this.name = 'MissingRequirementError';
  }
}

export class IntegrationError extends AppError {
  constructor(message, { hint = null, retryable = false, status = 502, details = null } = {}) {
    super('integration_error', message, { status, hint, retryable, details });
    this.name = 'IntegrationError';
  }
}

export class PausedError extends AppError {
  constructor(message, hint) {
    super('paused', message, { status: 423, hint });
    this.paused = true;
  }
}

/** A full disk: the file system's ENOSPC, or SQLite's "database or disk is full" (13). */
export const isDiskFull = (err) => err?.code === 'ENOSPC' || err?.errcode === 13;

export const diskFull = () => new AppError('disk_full', 'This laptop has no room left on the disk.', { status: 507, hint: 'Free some space, then try again.' });

export function toErrorPayload(err) {
  if (err instanceof AppError) {
    return { code: err.code, message: err.message, hint: err.hint, details: err.details };
  }
  return { code: 'internal_error', message: 'Unexpected error. See the job history or logs for details.', hint: null };
}
