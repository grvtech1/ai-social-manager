// Release 11: the writer picks a hook by judgment and the app's checks are rules; when they disagree, one line under AI PICK says
// which hook to take and why. Simple English. Data only, no imports.
export const HOOK_ADVICE = Object.freeze({
  take: 'But it passes {a} of {t} checks{misses}. Take the one marked Better take: it passes {b}.',
  keep: 'It passes {a} of {t} checks{misses}, but keep it: your script does not answer the ones that pass more.',
  misses: ' (it misses: {list})',
  tag: 'Better take',
  miss: Object.freeze({
    'hook.length': 'said in 3 seconds',
    'hook.formula': 'opening words',
    'hook.opener_style': 'first line style',
    'hook.early_value': 'something useful early',
  }),
});
