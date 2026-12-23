// UI3 D1c: the Facebook cut that waits for his OK (GET /api/content/:id .urls). Pure: no DOM, no network.
import { ownFile } from '../../core/own-path.js';

/** The cut's own-app address when the server says it needs his review, else '' (nothing to show, nothing to press). */
export const fbCutUrl = (detail) => (detail?.urls?.fbNeedsReview === true && ownFile(detail.urls.fb) ? detail.urls.fb : '');
