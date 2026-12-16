// Every state a row of the posts table can have. The screens give each one its own words; test/post-states-list.test.js reads
// the code that writes them and fails when one is missing here.

/** Read by the code but never written by it today. */
export const READ_ONLY_STATES = Object.freeze(['pending']);

export const POST_STATES = Object.freeze([
  ...READ_ONLY_STATES,
  'scheduled', 'uploading', 'processing_remote', 'needs_reconciliation', 'held_for_review',
  'published', 'scheduled_remote', 'uploaded_private', 'uploaded_unlisted', 'failed', 'missed', 'cancelled',
]);
