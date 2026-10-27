// Durable, non-idempotent submission. Callers schedule safe polls; they must never retry submit after uncertainty.
import crypto from 'node:crypto';
import { conflict, invalid, notFound } from '../../core/errors.js';
import { canonicalJson, sha256 } from '../../core/util.js';
import { veoReadiness } from './costs.js';

const REMOTE_ACTIVE = new Set(['submitting', 'running', 'importing', 'cancel-requested', 'needs-reconciliation']);
const POLLABLE = new Set(['running', 'importing', 'cancel-requested']);
const HELD = new Set(['reserved', 'held']);
const LEASE_MS = 2 * 60_000;
const copy = (x) => structuredClone(x);
const errorCode = (err) => /^[a-z_]{1,60}$/.test(err?.code ?? '') ? err.code : 'integration_error';
const reservationTotal = (s) => {
  const total = Object.values(s.attempts).filter((a) => HELD.has(a.reservation.status)).reduce((sum, a) => sum + a.reservation.maxCostMicros, s.spentMicros);
  if (!Number.isSafeInteger(total) || total < 0) throw conflict('The Veo reservation evidence is invalid');
  return total;
};

export function createVeoJobs({ store, client, config = {}, importOutput, now = () => new Date() } = {}) {
  if (!store?.read || !store?.transaction) throw new TypeError('Veo needs a persistent transactional store');
  const conf = () => typeof config === 'function' ? config() : config;
  const time = () => new Date(now()).toISOString();
  const find = (s, id) => { const a = Object.hasOwn(s.attempts, id) ? s.attempts[id] : null; if (!a) throw notFound('Veo attempt'); return a; };
  const update = (id, fn) => store.transaction((s) => { const a = find(s, id); fn(a, s); a.updatedAt = time(); return a; });
  const read = (id) => copy(find(store.read(), id));
  const canCall = () => {
    if (!client?.submit || !client?.poll || !client?.checkOperation) throw conflict('The official Veo backend is not configured', 'Keep using Flow import until account setup is authorized.');
  };

  const api = {
    get: read,
    list: ({ contentId } = {}) => Object.values(store.read().attempts).filter((a) => !contentId || a.intent.contentId === contentId).map(copy),
    readiness: (intent, consent = null) => veoReadiness(conf(), intent, consent, { now: now() }),
    budget: () => { const s = store.read(); return { committedMicros: reservationTotal(s), spentMicros: s.spentMicros, currency: 'USD', appliesTo: 'this app only' }; },

    prepare({ intent, consent }) {
      const ready = veoReadiness(conf(), intent, consent, { now: now() });
      if (!ready.ready) throw invalid('Veo generation is not ready', ready.reasons);
      const c = conf();
      return store.transaction((s) => {
        // A consent ID is single-use, even if its first request failed or was cancelled.
        const priorConsent = Object.values(s.attempts).find((a) => a.consent.authorizationId === consent.authorizationId);
        if (priorConsent) {
          if (priorConsent.digest !== ready.digest) throw conflict('This generation authorization belongs to a different shot');
          return priorConsent;
        }
        const sameLive = Object.values(s.attempts).find((a) => a.digest === ready.digest && (REMOTE_ACTIVE.has(a.status) || a.status === 'queued'));
        if (sameLive) return sameLive;
        const available = Math.min(c.budgetMicros, c.billingEvidence.availableMicros);
        if (reservationTotal(s) + ready.estimate.maxCostMicros > available) throw conflict('Other Veo attempts already reserve this allowance', 'Resolve their billing evidence or cancel requests that have not been submitted.');
        if (Object.keys(s.attempts).length >= 1000) throw conflict('The Veo attempt ledger needs archival before another request');
        const stamp = time();
        const id = `veo_${crypto.randomUUID().replaceAll('-', '')}`;
        const a = { id, status: 'queued', intent: ready.intent, digest: ready.digest, quote: ready.estimate,
          consent: { authorizationId: consent.authorizationId, digest: consent.digest, approvedBy: 'creator', approvedAt: consent.approvedAt,
            expiresAt: consent.expiresAt, maxCostMicros: consent.maxCostMicros, mediaAssetIds: [...consent.mediaAssetIds],
            provider: consent.provider, retentionAcknowledged: true },
          reservation: { status: 'reserved', maxCostMicros: ready.estimate.maxCostMicros, currency: 'USD' },
          operationName: null, createdAt: stamp, updatedAt: stamp, pollCount: 0, pollFailures: 0, candidate: null,
          remoteTerminationConfirmed: false, cleanup: 'retained', lastError: null };
        s.attempts[id] = a;
        return a;
      });
    },

    async submit(id) {
      canCall();
      const owner = crypto.randomUUID();
      const claimed = store.transaction((s) => {
        const a = find(s, id);
        if (a.status !== 'queued') return { claimed: false, attempt: a };
        const ready = veoReadiness(conf(), a.intent, a.consent, { now: now() });
        if (!ready.ready || ready.digest !== a.digest || canonicalJson(ready.estimate) !== canonicalJson(a.quote)) throw invalid('The saved Veo authorization must be refreshed before submission', ready.reasons);
        const currentConfig = conf();
        if (reservationTotal(s) > Math.min(currentConfig.budgetMicros, currentConfig.billingEvidence.availableMicros)) throw conflict('The current Veo allowance no longer covers the reserved requests');
        if (Object.values(s.attempts).some((other) => other.id !== id && REMOTE_ACTIVE.has(other.status))) throw conflict('One Veo generation is already active or unresolved', 'Finish or reconcile it before submitting another shot.');
        a.status = 'submitting';
        a.reservation.status = 'held';
        a.submissionStartedAt = time();
        a.submitLease = { owner, until: new Date(new Date(now()).getTime() + LEASE_MS).toISOString() };
        a.updatedAt = time();
        return { claimed: true, attempt: a };
      });
      if (!claimed.claimed) return claimed.attempt;
      try {
        const result = await client.submit(claimed.attempt.intent);
        const operationName = client.checkOperation(result?.operationName);
        return update(id, (a) => {
          // Cancellation may arrive while the POST is in flight; still retain its operation ID.
          a.operationName = operationName;
          a.remoteAcceptedAt = time();
          delete a.submitLease;
          if (a.status !== 'cancel-requested') a.status = 'running';
          a.nextPollAt = time();
          a.lastError = null;
        });
      } catch (err) {
        return update(id, (a) => {
          delete a.submitLease;
          a.status = 'needs-reconciliation';
          a.lastError = { code: errorCode(err), message: 'The generation outcome is unknown. Do not submit again; reconcile this attempt.' };
          // A network failure or rejected response is not evidence that no charge occurred.
        });
      }
    },

    async poll(id, { force = false } = {}) {
      canCall();
      const owner = crypto.randomUUID();
      const lease = store.transaction((s) => {
        const a = find(s, id);
        const t = new Date(now()).getTime();
        if (!POLLABLE.has(a.status) || !a.operationName || (a.pollLease && Date.parse(a.pollLease.until) > t)
          || (!force && ((a.nextPollAt && Date.parse(a.nextPollAt) > t) || a.pollFailures >= 8))) return { claimed: false, attempt: a };
        client.checkOperation(a.operationName);
        a.pollLease = { owner, until: new Date(t + LEASE_MS).toISOString() };
        a.pollCount += 1;
        a.updatedAt = time();
        return { claimed: true, attempt: a };
      });
      if (!lease.claimed) return lease.attempt;
      try {
        const result = await client.poll(lease.attempt.operationName);
        if (result?.operationName && result.operationName !== lease.attempt.operationName) throw invalid('The Veo poll returned a different operation');
        let a = read(id);
        if (a.pollLease?.owner !== owner) return a;
        if (result.done !== true) return update(id, (current) => {
          if (current.pollLease?.owner !== owner) return;
          delete current.pollLease;
          current.pollFailures = 0;
          current.lastError = null;
          current.nextPollAt = new Date(new Date(now()).getTime() + 10_000).toISOString();
        });
        if (a.status === 'cancel-requested') return update(id, (current) => {
          delete current.pollLease;
          current.status = 'cancelled'; current.remoteDoneAt = time();
          current.lastError = { code: 'locally_cancelled', message: 'The remote operation finished after local cancellation; no clip was selected or assembled.' };
        });
        if (result.error || !Array.isArray(result.videos) || result.videos.length !== 1) return update(id, (current) => {
          delete current.pollLease;
          current.status = 'failed'; current.remoteDoneAt = time();
          current.lastError = { code: result.error ? 'provider_failed' : 'missing_output', message: result.error ? 'Veo reported a failed generation; the reservation remains until billing is reconciled.' : 'Veo did not return exactly one usable output. This shot remains unresolved.' };
        });
        if (typeof importOutput !== 'function') throw conflict('The Veo importer is not configured');
        a = update(id, (current) => { current.status = 'importing'; current.remoteDoneAt = time(); });
        const candidate = await importOutput({ attempt: a, video: result.videos[0] });
        if (!candidate?.id || candidate.status !== 'needs-review' || !/^[a-f0-9]{64}$/.test(candidate.sha256 ?? '')) throw invalid('The Veo importer did not return a verified needs-review candidate');
        return update(id, (current) => {
          if (current.pollLease?.owner !== owner) return;
          delete current.pollLease;
          if (current.status === 'cancel-requested') {
            current.status = 'cancelled'; current.retainedCandidate = candidate;
            current.lastError = { code: 'locally_cancelled', message: 'The imported technical output is retained; local cancellation prevents its selection.' };
          } else {
            current.candidate = candidate; current.status = 'needs-review'; current.lastError = null;
          }
          current.importedAt = time();
          current.pollFailures = 0;
        });
      } catch (err) {
        return update(id, (a) => {
          if (a.pollLease?.owner !== owner) return;
          delete a.pollLease;
          a.pollFailures += 1;
          const importing = a.status === 'importing';
          if (importing) a.status = 'failed';
          a.lastError = { code: errorCode(err), message: importing ? 'The generated MP4 failed import checks. The shot remains unresolved; no replacement was chosen.' : 'The status read failed; the saved operation ID is retained. Generation will not be submitted again.' };
          const retry = Number.isSafeInteger(err?.retryAfterMs) ? err.retryAfterMs : Math.min(600_000, 10_000 * 2 ** Math.min(a.pollFailures, 6));
          a.nextPollAt = new Date(new Date(now()).getTime() + Math.max(1000, Math.min(600_000, retry))).toISOString();
        });
      }
    },

    cancel(id) {
      return update(id, (a) => {
        a.cancelRequestedAt ??= time();
        if (a.status === 'queued') { a.status = 'cancelled'; a.reservation.status = 'released'; }
        else if (REMOTE_ACTIVE.has(a.status) && a.status !== 'needs-reconciliation') a.status = 'cancel-requested';
        else if (a.status === 'needs-review') { a.status = 'cancelled'; a.retainedCandidate = a.candidate; a.candidate = null; }
        // This adapter does not claim that Google stopped the operation or refunded anything.
        a.remoteTerminationConfirmed = false;
      });
    },

    async recover({ poll = true } = {}) {
      store.transaction((s) => {
        const t = new Date(now()).getTime();
        for (const a of Object.values(s.attempts)) {
          if (['submitting', 'cancel-requested'].includes(a.status) && !a.operationName && (!a.submitLease || Date.parse(a.submitLease.until) <= t)) {
            a.status = 'needs-reconciliation'; delete a.submitLease;
            a.lastError = { code: 'submission_interrupted', message: 'The app stopped before the operation ID was saved. Do not resubmit; reconcile the remote outcome.' };
            a.updatedAt = time();
          }
        }
      });
      if (poll) for (const a of Object.values(store.read().attempts)) if (POLLABLE.has(a.status) && a.operationName) await api.poll(a.id);
      return api.list();
    },

    async retryImport(id) {
      update(id, (a) => {
        if (a.status !== 'failed' || !a.operationName || !a.remoteDoneAt || a.cancelRequestedAt || a.lastError?.code === 'provider_failed' || a.lastError?.code === 'missing_output') throw conflict('Only a failed local import can be retried without new generation');
        a.status = 'running'; a.pollFailures = 0; a.nextPollAt = time(); a.lastError = null;
      });
      return api.poll(id, { force: true });
    },

    reconcile(id, { operationName, evidenceId, approvedBy } = {}) {
      canCall();
      if (approvedBy !== 'creator' || typeof evidenceId !== 'string' || !evidenceId.trim()) throw invalid('Reconciliation needs the creator and verified operation evidence');
      client.checkOperation(operationName);
      return update(id, (a) => {
        if (a.status !== 'needs-reconciliation') throw conflict('Only an uncertain submission needs operation reconciliation');
        a.operationName = operationName;
        a.reconciliation = { evidenceId, approvedBy, at: time() };
        a.status = a.cancelRequestedAt ? 'cancel-requested' : 'running'; a.lastError = null;
        a.nextPollAt = time();
      });
    },

    settle(id, { actualMicros, evidenceId, approvedBy } = {}) {
      if (!Number.isSafeInteger(actualMicros) || actualMicros < 0 || approvedBy !== 'creator' || typeof evidenceId !== 'string' || !evidenceId.trim()) throw invalid('Settlement needs verified actual usage and creator acknowledgement');
      return update(id, (a, s) => {
        if (REMOTE_ACTIVE.has(a.status) || a.status === 'queued') throw conflict('Resolve the remote attempt before settling its cost');
        if (a.reservation.status === 'settled') {
          if (a.reservation.actualMicros !== actualMicros || a.reservation.evidenceId !== evidenceId) throw conflict('This attempt already has different settled billing evidence');
          return;
        }
        if (a.reservation.status === 'released' && actualMicros) throw conflict('An unsubmitted cancelled request cannot be billed through this settlement');
        if (actualMicros > a.reservation.maxCostMicros) throw conflict('Actual usage exceeded the approved maximum', 'Reconcile the account outside this app; no additional request is authorized.');
        if (!Number.isSafeInteger(s.spentMicros + actualMicros)) throw conflict('The Veo usage ledger exceeds its supported range');
        s.spentMicros += actualMicros;
        a.reservation = { ...a.reservation, status: 'settled', actualMicros, evidenceId, settledAt: time() };
      });
    },
  };
  return api;
}

/** Stable cache key for intent/attempt references; never use it as provider idempotency. */
export const veoAttemptFingerprint = (attempt) => sha256(canonicalJson({ id: attempt.id, digest: attempt.digest, operationName: attempt.operationName, candidate: attempt.candidate?.sha256 ?? null }));
