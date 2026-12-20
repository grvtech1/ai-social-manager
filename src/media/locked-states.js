// The item states in which a video may no longer be rendered or changed. Its own file so insert-overlay.js and render.js share it without importing each other.
export const LOCKED_STATES = new Set(['approved', 'scheduled', 'uploading', 'published']);
