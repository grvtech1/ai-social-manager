// Release 11: the writer picks a hook by judgment and the app's checks are rules; when they disagree, one line under AI PICK says
// which hook to take and why. Simple English. Data only, no imports.
export const HOOK_ADVICE = Object.freeze({
  take: 'Take the one marked Better take: it passes {b} checks, this one {a}.{misses}',
  keep: 'Keep this hook: your script answers it, not the ones with more checks. This one passes {a} of {t}.{misses}',
  keepOther: 'Keep this hook: the ones with more checks have a number without a source, or no answer in your script. This one passes {a} of {t}.{misses}',
  misses: ' Missing here: {list}.',
  tag: 'Better take',
  miss: Object.freeze({
    'hook.length': 'a 3-second length',
    'hook.formula': 'a known opening',
    'hook.opener_style': 'a calm first line',
    'hook.early_value': 'something useful early',
  }),
});
