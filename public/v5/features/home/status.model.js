// App v5 Home: does posting go out by itself right now? From the Safety screen's own reading of the app (GET /api/ops, safety.model.js readOps)
// and the posting mode of the settings. It says "on" only when every part that posting needs is known to run. Pure: no DOM, no network.

/**
 * The sign-ins posts go out with: answer = GET /api/preflight (undefined while it loads, null when it could not be read), platforms = the ones the
 * settings post to. Its token-* rows are only there for a connected platform, so a missing row is a missing sign-in.
 * -> 'ok' | 'bad' | undefined (loading) | null (not known).
 */
export function signInState(answer, platforms) {
  if (answer === undefined) return undefined;
  if (!Array.isArray(answer?.checks) || !Array.isArray(platforms)) return null;
  const good = (platform) => answer.checks.some((c) => c?.id === `token-${platform}` && c.level !== 'block');
  return platforms.every(good) ? 'ok' : 'bad';
}

/**
 * safety = the Safety controller's state { phase, ops }; mode = settings.publishing.mode, undefined while it loads, null when it could not be read;
 * signIn = signInState(...); offline = the app's last answer to this page failed, so what is known may be old.
 * -> 'loading' | 'unknown' | 'stopped' | 'manual' | 'paused' | 'check' | 'signin' | 'on'.
 */
export function postingState(safety, { mode, signIn, offline = false }) {
  const { ops, phase } = safety;
  if (ops?.stopped) return 'stopped';
  if (offline || (!ops && phase === 'failed') || mode === null) return 'unknown';
  if (!ops || mode === undefined) return 'loading';
  if (mode === 'export_only') return 'manual';
  if (ops.paused.publishing || ops.paused.worker) return 'paused';
  if (ops.worker.running !== true || ops.worker.problem) return 'check';
  if (signIn === undefined) return 'loading';
  if (signIn === null) return 'unknown';
  return signIn === 'ok' ? 'on' : 'signin';
}
