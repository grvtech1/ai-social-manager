// The item states in which a video may no longer be rendered or changed. Its own file so insert-overlay.js and render.js share it without importing each other.
export const LOCKED_STATES = new Set(['approved', 'scheduled', 'uploading', 'published']);
// The item states in which a draft of its edit is refused (edit-drafts.js assertEditableState): "make a new version" cannot be offered there.
export const DRAFT_REFUSED_STATES = Object.freeze(['uploading', 'published', 'cancelled']);
