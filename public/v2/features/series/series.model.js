// Phase 1: pure model logic for the Series page (no DOM, no network).
// All functions return new frozen objects; nothing mutates inputs.
import { STRINGS } from '../../strings/en.js';

const S = STRINGS.series;

/** Map a stage string to a human-readable label. */
export function stageLabel(stage) {
  return S.stages[stage] ?? stage ?? '—';
}

/** Map a step status to a human-readable label. */
export function stepStatusLabel(status) {
  return S.episode.stepStatus[status] ?? status ?? '—';
}

/** Map a check key to a human-readable label. */
export function checkLabel(key) {
  return S.episode.checks[key] ?? key;
}

/** Map a check status to a human-readable label. */
export function checkStatusLabel(status) {
  return S.episode.checkStatus[status] ?? status ?? '—';
}

/**
 * Build the stepper data from an episode's step list.
 * Returns a frozen array of { kind, status, label } objects in flow order.
 */
const STEP_ORDER = ['voice', 'pick', 'timeline', 'stills', 'render', 'gate', 'file'];

export function buildStepper(steps) {
  // Find the latest non-superseded step for each kind
  const byKind = {};
  for (const s of steps ?? []) {
    if (s.status === 'superseded') continue;
    const existing = byKind[s.kind];
    if (!existing || s.created_at > existing.created_at) byKind[s.kind] = s;
  }
  return Object.freeze(STEP_ORDER.map((kind) => {
    const step = byKind[kind];
    return Object.freeze({
      kind,
      status: step?.status ?? 'waiting',
      label: S.episode.steps[kind] ?? kind,
      stepId: step?.id ?? null,
    });
  }));
}

/**
 * Derive the next suggested action for an episode, given its stage.
 * Phase 1: read-only — no actions are available yet.
 */
export function nextAction(stage, steps) {
  // Phase 1: no write actions; buttons are absent
  return null;
}

/**
 * Build a view model for one episode list row.
 */
export function episodeRow(episode) {
  return Object.freeze({
    id: episode.id,
    reel_rel: episode.reel_rel,
    series: episode.series,
    number: episode.number,
    title: episode.title,
    stageLabel: stageLabel(episode._stage ?? null),
  });
}

/** Build a view model for the episode detail page. */
export function episodeDetail(episode, steps, readiness) {
  return Object.freeze({
    id: episode.id,
    reel_rel: episode.reel_rel,
    series: episode.series,
    number: episode.number,
    title: episode.title,
    stepper: buildStepper(steps),
    readiness: readiness ? Object.freeze({
      stage: readiness.stage,
      stageLabel: stageLabel(readiness.stage),
      scriptLines: readiness.scriptLines,
      unitCount: readiness.unitCount,
      checks: Object.freeze((readiness.checks ?? []).map((c) => Object.freeze({
        key: c.key,
        label: checkLabel(c.key),
        status: c.status,
        statusLabel: checkStatusLabel(c.status),
        path: c.path,
      }))),
    }) : null,
  });
}
