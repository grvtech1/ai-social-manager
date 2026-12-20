// Image post design tools (P09 step 4): the words of the Settings card, the Make form, the list tags, the single picture, the short guide,
// Undo and the status lines. Every control that uses them shows only while Settings > AI > Design tools for image posts is on.
// Same rules as en.js: simple English, sentence case, no Hinglish. Pure: no DOM, no imports.
export const design = {
  settings: {
    title: 'Image post design tools', sub: 'Short guides, single pictures, undo and export for image posts.',
    label: 'Design tools for image posts', help: 'Adds Short guide, Make one picture, Undo and Export picture. Off by default.',
    savedOn: 'Design tools for image posts are on.', savedOff: 'Design tools for image posts are off.', failed: 'Could not save the design tools setting.',
  },
  off: 'Design tools for image posts are switched off. Turn them on in Settings, AI.',
  make: {
    what: 'What do you want to make?', carousel: 'Carousel (4 to 9 slides)', guide: 'Short guide (6 slides: question, examples, how to choose, caveat)',
  },
  empty: 'No posts yet. Make a carousel or a short guide.',
  tags: { single: 'Single picture', guide: 'Short guide', madeFrom: 'Made from: {title}' },
  slideTools: { label: 'Design tools', single: 'Make one picture from this slide', undo: 'Undo last change' },
  reasons: {
    notSingle: 'This kind of slide cannot be a single picture.', posted: 'This post is already posted, so it cannot be undone.', nothing: 'Nothing to undo yet.',
    needsApproval: 'You will need to approve again.',
    notClassic: 'A single picture uses the classic look.', // the server's own sentence
    notReady: 'This post is not ready. Wait for it to finish, or pick a ready post.', // the server's own sentence
    postedSingle: 'This post is already posted. Make a new post instead.',
  },
  singleStarted: 'Making the picture. It takes about a minute.',
  undone: 'Undone. The app is drawing the slides again.', undoConflict: 'This post changed. Look again, then undo.',
  single: {
    ready: 'Ready: export the picture, then post it yourself.', approved: 'Approved. Export the picture when you are ready.', export: 'Export picture',
    saved: 'Picture saved. Nothing was posted. Post it yourself from this folder:',
    altLabel: 'Short description for people who cannot see the picture', altNeeded: 'Add a short description first.',
  },
  status: { changed: 'This changed after approval. Approve again.', smallText: 'Approved with a small-text warning.', hookGone: 'The slide your hook points to was removed.' },
  checks: { anyway: 'Approve anyway' },
  sources: { label: 'Sources page (added by the app)', limits: '6 slides you wrote, plus a Sources page the app adds.' },
  pngOnly: 'This picture has no text the app can edit. You can still change the caption.',
};
