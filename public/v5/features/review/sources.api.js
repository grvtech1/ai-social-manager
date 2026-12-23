/** "The page still says this": the source counts as checked and the checks run again (src/content/source-confirm.js). */
export const confirmSource = (api, id, sourceId, expectedVersionId) => api('POST', `/api/content/${encodeURIComponent(id)}/sources/${encodeURIComponent(sourceId)}/confirm`, { expectedVersionId });
