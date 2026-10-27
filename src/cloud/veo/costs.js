// No catalogue number is a price quote. Account-specific evidence and exact human consent are required.
import { canonicalJson, sha256 } from '../../core/util.js';
import { validateVeoRequest } from './capabilities.js';

const DAY = 24 * 60 * 60_000;
const nonnegative = (n) => Number.isSafeInteger(n) && n >= 0;
const fresh = (e, now, age = DAY) => e && Number.isFinite(Date.parse(e.verifiedAt))
  && Date.parse(e.verifiedAt) <= now && now - Date.parse(e.verifiedAt) <= age
  && Number.isFinite(Date.parse(e.expiresAt)) && Date.parse(e.expiresAt) > now;

export function intentDigest(intent, quote) {
  return sha256(canonicalJson({ intent, quote }));
}

export function estimateVeo(intent, price, { now = new Date() } = {}) {
  const t = new Date(now).getTime();
  if (!fresh(price, t) || price.unit !== 'second' || price.currency !== 'USD'
    || !Number.isSafeInteger(price.microsPerSecond) || price.microsPerSecond <= 0
    || price.model !== intent.model || price.resolution !== intent.resolution || price.generateAudio !== intent.generateAudio
    || typeof price.evidenceId !== 'string' || !price.evidenceId.trim()) return null;
  const seconds = intent.durationSeconds * intent.sampleCount;
  const maxCostMicros = seconds * price.microsPerSecond;
  if (!Number.isSafeInteger(maxCostMicros)) return null;
  return { currency: 'USD', unit: 'second', seconds, samples: intent.sampleCount,
    microsPerSecond: price.microsPerSecond, maxCostMicros, evidenceId: price.evidenceId,
    verifiedAt: price.verifiedAt, expiresAt: price.expiresAt };
}

/** Pure, offline readiness. config is trusted server configuration; never accept it in a browser request. */
export function veoReadiness(config = {}, rawIntent, consent = null, { now = new Date() } = {}) {
  const reasons = [];
  const t = new Date(now).getTime();
  let intent;
  try { intent = validateVeoRequest(rawIntent, { now }); } catch (err) { reasons.push({ code: 'invalid_shot', message: err.message }); }
  if (config.enabled !== true) reasons.push({ code: 'disabled', message: 'Direct Veo generation is off; Flow import remains available' });
  if (!intent) return { ready: false, reasons, intent: null, estimate: null, digest: null };
  if (config.project !== intent.project || config.region !== intent.region || !config.models?.includes(intent.model)) reasons.push({ code: 'account_mismatch', message: 'The approved project, region and model must match this shot' });
  const access = config.accessEvidence;
  if (!fresh(access, t) || access.project !== intent.project || access.region !== intent.region || !access.models?.includes(intent.model)
    || typeof access.evidenceId !== 'string' || !access.evidenceId.trim()) reasons.push({ code: 'access_unverified', message: 'Model access and account entitlement have not been verified for this project' });
  const quote = estimateVeo(intent, config.price, { now });
  if (!quote) reasons.push({ code: 'price_unverified', message: 'A current price with a verified billing unit is required' });
  // Standing policy is no new spending. A credit balance alone is insufficient evidence of zero cash liability.
  const billing = config.billingEvidence;
  if (!fresh(billing, t) || billing.project !== intent.project || billing.zeroCashLiabilityVerified !== true
    || !nonnegative(billing.availableMicros) || typeof billing.evidenceId !== 'string' || !billing.evidenceId.trim()) {
    reasons.push({ code: 'billing_unverified', message: 'The no-new-spending policy is not verified; a Flow balance or budget alert cannot authorize an API charge' });
  }
  if (!nonnegative(config.budgetMicros) || (quote && (config.budgetMicros < quote.maxCostMicros || !nonnegative(billing?.availableMicros) || billing.availableMicros < quote.maxCostMicros))) reasons.push({ code: 'budget', message: 'The bounded request exceeds the verified allowance' });
  const digest = quote ? intentDigest(intent, quote) : null;
  const inputs = intent.references.map((x) => x.assetId).sort();
  if (!consent || !digest || consent.digest !== digest || consent.approvedBy !== 'creator'
    || typeof consent.authorizationId !== 'string' || !consent.authorizationId.trim()
    || !Number.isFinite(Date.parse(consent.approvedAt)) || Date.parse(consent.approvedAt) > t
    || t - Date.parse(consent.approvedAt) > DAY || !(Date.parse(consent.expiresAt) > t)
    || Date.parse(consent.expiresAt) - Date.parse(consent.approvedAt) > DAY
    || !nonnegative(consent.maxCostMicros) || (quote && consent.maxCostMicros < quote.maxCostMicros)
    || !Array.isArray(consent.mediaAssetIds) || consent.mediaAssetIds.some((x) => typeof x !== 'string')
    || canonicalJson(consent.mediaAssetIds.slice().sort()) !== canonicalJson(inputs)
    || consent.provider !== 'google-cloud' || consent.retentionAcknowledged !== true) {
    reasons.push({ code: 'consent', message: 'Approve this exact shot, inputs, provider retention and maximum cost before generation' });
  }
  return { ready: reasons.length === 0, reasons, intent, estimate: quote, digest,
    limits: { samples: 1, activeGenerations: 1, newSpendingMicros: 0 } };
}
