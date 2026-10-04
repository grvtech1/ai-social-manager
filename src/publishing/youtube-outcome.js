// A requested upload/schedule is not proof that a video is public. Use the remote response.
export function youtubeOutcome(status, { requestedPublishAt = null, now = Date.now() } = {}) {
  if (!status?.exists) return { state: 'needs_reconciliation', note: 'YouTube has not confirmed this video exists. Check the platform before retrying; another upload could create a duplicate.' };
  if (['failed', 'rejected', 'deleted'].includes(status.uploadStatus) || ['failed', 'terminated'].includes(status.processingStatus)) {
    return { state: 'failed', note: `YouTube could not process this upload (${status.failureReason ?? status.rejectionReason ?? status.uploadStatus ?? status.processingStatus}). Check YouTube Studio before retrying.` };
  }
  const ready = status.uploadStatus === 'processed' || status.processingStatus === 'succeeded';
  const publishAt = status.privacyStatus === 'private' && Date.parse(status.publishAt) > now ? status.publishAt : null;
  if (publishAt) return { state: 'scheduled_remote', publishAt, note: `YouTube confirms a private upload scheduled for ${publishAt}; public availability will be checked afterwards.` };
  if (!ready) return { state: 'processing_remote', note: 'Uploaded; YouTube has not confirmed processing is complete. The app will check again without uploading another copy.' };
  if (status.privacyStatus === 'public') return { state: 'published', note: null };
  if (status.privacyStatus === 'unlisted') return { state: 'uploaded_unlisted', note: 'YouTube confirms this video is unlisted. It is available by link, but is not a public post.' };
  if (status.privacyStatus === 'private') return {
    state: 'uploaded_private',
    note: `${requestedPublishAt ? 'The requested public schedule is not confirmed. ' : ''}YouTube confirms this video is private. If an API-project restriction applies, complete the YouTube API audit or export the original file for a separate native Studio upload. Check for duplicates first.`,
  };
  return { state: 'needs_reconciliation', note: 'YouTube returned an unknown visibility status. Check the platform before retrying.' };
}
