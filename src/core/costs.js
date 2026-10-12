// Spending limits and the cost ledger. Every paid call must pass assertBudget() first and
// record its estimate (and actual usage when the provider reports it) afterwards.
import { readJsonConfig } from '../config.js';
import { BudgetExceededError, MissingRequirementError } from './errors.js';
import { localDate, nowIso } from './util.js';

let pricingCache = null;
export function loadPricing() {
  if (!pricingCache) pricingCache = readJsonConfig('pricing.json');
  return pricingCache;
}

export function llmRates(settings, provider, model) {
  if (provider === 'anthropic') {
    const rate = loadPricing().anthropic[model];
    if (!rate) {
      throw new MissingRequirementError(
        `No price is known for model "${model}"`,
        'Pick a listed model in Setup → AI, or add its price to config/pricing.json.'
      );
    }
    return rate;
  }
  if (provider === 'openai_compatible') {
    const { inputPerMTok, outputPerMTok, baseUrl } = settings.ai.openaiCompatible;
    const local = /^https?:\/\/(127\.0\.0\.1|localhost)/.test(baseUrl);
    if (!local && !(inputPerMTok > 0 && outputPerMTok > 0)) {
      throw new MissingRequirementError(
        'Token prices for the OpenAI-compatible provider are not set',
        'Enter input/output $ per million tokens in Setup → AI so spending limits can be enforced.'
      );
    }
    return { inputPerMTok, outputPerMTok };
  }
  if (provider === 'gemini') {
    // A free-tier key costs nothing. With Google billing on, calls wait for real rates (like OpenAI
    // above), so the spending limits can count them: no silent charges.
    const { freeTier = true, inputPerMTok = 0, outputPerMTok = 0 } = settings.ai.gemini ?? {};
    if (freeTier) return { inputPerMTok: 0, outputPerMTok: 0 };
    if (!(inputPerMTok > 0 && outputPerMTok > 0)) {
      throw new MissingRequirementError('Gemini token prices are not set',
        'Billing is on for the Gemini key: enter input/output $ per million tokens in Setup → AI, or tick "free-tier key" if billing is off.');
    }
    return { inputPerMTok, outputPerMTok };
  }
  return { inputPerMTok: 0, outputPerMTok: 0 };
}

export function estimateTokens(text) {
  // ~3.5 characters per token for English prose; deliberately conservative.
  return Math.ceil(String(text ?? '').length / 3.5);
}

export function llmCost(rate, inputTokens, outputTokens) {
  return (inputTokens * rate.inputPerMTok + outputTokens * rate.outputPerMTok) / 1_000_000;
}

export function spendSummary(db, timeZone, now = new Date()) {
  const day = localDate(now, timeZone);
  const month = day.slice(0, 7);
  const sum = (where, ...p) =>
    db.get(`SELECT COALESCE(SUM(COALESCE(actual_usd, estimated_usd)), 0) AS v FROM cost_ledger WHERE ${where}`, ...p).v;
  return {
    day,
    month,
    today: sum('day = ?', day),
    thisMonth: sum('month = ?', month),
    byProvider: db.all(
      'SELECT provider, operation, COUNT(*) AS calls, ROUND(SUM(COALESCE(actual_usd, estimated_usd)), 4) AS usd FROM cost_ledger WHERE month = ? GROUP BY provider, operation ORDER BY usd DESC',
      month
    ),
  };
}

/** Throws BudgetExceededError when a paid call of `estimateUsd` would break a limit. */
export function assertBudget(db, settings, ops, estimateUsd, label = 'paid generation') {
  if (estimateUsd <= 0) return;
  if (ops.paused.paidGeneration) {
    throw new BudgetExceededError(`Paid generation is paused, so "${label}" was not run`, 'Resume paid generation in Operations, or switch to the free template/local voice providers.');
  }
  const { budget } = settings;
  if (estimateUsd > budget.perJobMaxUsd) {
    throw new BudgetExceededError(
      `"${label}" is estimated at $${estimateUsd.toFixed(3)}, above the per-job cap of $${budget.perJobMaxUsd.toFixed(2)}`,
      'Raise the per-job cap in Setup → Budget, choose a cheaper model, or lower the effort setting.'
    );
  }
  const spend = spendSummary(db, settings.publishing.timezone);
  if (spend.today + estimateUsd > budget.dailyUsd) {
    throw new BudgetExceededError(
      `Daily limit reached: $${spend.today.toFixed(3)} spent of $${budget.dailyUsd.toFixed(2)}; "${label}" needs ~$${estimateUsd.toFixed(3)}`,
      'Paid generation resumes tomorrow (Asia/Kolkata day), or raise the daily limit in Setup → Budget. Free providers keep working.'
    );
  }
  if (spend.thisMonth + estimateUsd > budget.monthlyUsd) {
    throw new BudgetExceededError(
      `Monthly limit reached: $${spend.thisMonth.toFixed(2)} spent of $${budget.monthlyUsd.toFixed(2)}`,
      'Raise the monthly limit in Setup → Budget or wait for next month. Free providers keep working.'
    );
  }
}

export function recordCost(db, settings, entry) {
  const now = new Date();
  const day = localDate(now, settings.publishing.timezone);
  db.run(
    `INSERT INTO cost_ledger (at, day, month, provider, operation, model, units_json, estimated_usd, actual_usd, job_id, content_id, cached)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    nowIso(),
    day,
    day.slice(0, 7),
    entry.provider,
    entry.operation,
    entry.model ?? null,
    entry.units ? JSON.stringify(entry.units) : null,
    entry.estimatedUsd ?? 0,
    entry.actualUsd ?? null,
    entry.jobId ?? null,
    entry.contentId ?? null,
    entry.cached ? 1 : 0
  );
}
