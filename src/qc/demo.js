// A demo point shows the real thing: your screen recording (or at least a real screenshot) of
// doing it, not a drawing that describes it. "Settings kholo, Personalization pe jao" over a text
// card is what makes a tutorial look made-up. Advice, never a blocker.

/** True when a point shows real footage of the steps: a screen recording, or a real screenshot. */
export const showsRealScreen = (scene) => scene.broll?.kind === 'recording' || scene.visual.type === 'media';

/** QC check: every demo point shows the real screen; null when the video has no demo points. */
export function demoCheck(pkg) {
  const demos = pkg.scenes.map((s, i) => ({ s, n: i + 1 })).filter(({ s }) => s.role === 'demo');
  if (!demos.length) return null;
  const drawn = demos.filter(({ s }) => !showsRealScreen(s));
  const base = { id: 'demo.real', group: 'Human', label: 'Demo points show the real screen' };
  if (!drawn.length) return { ...base, status: 'pass', detail: `${demos.length} demo point(s), each with a real screen recording or screenshot.`, fix: null };
  return {
    ...base,
    status: 'warn',
    detail: `Point${drawn.length > 1 ? 's' : ''} ${drawn.map((d) => d.n).join(', ')} ${drawn.length > 1 ? 'are demos' : 'is a demo'} but show${drawn.length > 1 ? '' : 's'} a drawn card, not your screen.`,
    fix: 'Record your screen doing the steps (phone: the screen recorder in quick settings; PC: Win+Shift+R), slowly, pausing after each tap, and add it to that point as a Screen recording. That point then shows you on top and your screen below.',
  };
}
