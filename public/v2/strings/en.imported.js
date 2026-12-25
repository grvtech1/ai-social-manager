// Imported carousel designs (P04 A5): the badge, notes and buttons on an imported post, which the app keeps as made.
// Same rules as en.js: simple English, sentence case, no Hinglish. Pure: no DOM, no imports.
export const imported = {
  readOnly: 'Imported design · read-only', pending: 'Imported design · checks pending', failed: 'Imported design · checks failed', notVerified: 'Imported design · not verified',
  why: "Imported designs can't be edited here. Copy it to a template to change it.",
  pendingNote: 'The app has not finished checking the saved pictures.', failedNote: 'The check found a picture that is missing or changed. Fix the files, then run the checks again.', notVerifiedNote: 'This design was filed before the app kept proof of its pictures.',
  copy: 'Copy to template', copyHelp: 'Makes a new post you can edit. This design stays as it is.', copied: 'A copy was made. You can edit it.', copiedBefore: 'This design was copied before. Opening that copy.',
  approveBlocked: 'The checks of this imported design are not finished or have failed. Run the checks again.', more: 'and {n} more',
  runChecks: 'Run checks again', checking: 'Checking now', checksQueued: 'The checks are running.',
};

// Asked before an app render takes the place of a finished video that was brought in.
export const replacesFinished = { title: 'Replace the finished video?', body: 'This replaces your finished video with a new one made by the app. Continue?', confirmLabel: 'Make a new one', cancelLabel: 'Keep it' };
