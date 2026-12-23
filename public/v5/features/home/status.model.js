// App v5 Home: does posting go out by itself right now? From the Safety screen's own reading of the app (GET /api/ops, safety.model.js readOps)
// and the posting mode of the settings. It says "on" only when every part that posting needs is known to run. Pure: no DOM, no network.

/**
 * safety = the Safety controller's state { phase, ops }; mode = settings.publishing.mode, undefined while it loads, null when it could not be read.
 * -> 'loading' | 'unknown' | 'stopped' | 'manual' | 'paused' | 'check' | 'on'.
 */
export function postingState(safety, mode) {
  const { ops, phase } = safety;
  if (ops?.stopped) return 'stopped';
  if ((!ops && phase === 'failed') || mode === null) return 'unknown';
  if (!ops || mode === undefined) return 'loading';
  if (mode === 'export_only') return 'manual';
  if (ops.paused.publishing || ops.paused.worker) return 'paused';
  return ops.worker.running === true && !ops.worker.problem ? 'on' : 'check';
}
