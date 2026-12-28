// UI3: the calls of "add videos", all to this laptop's own app (src/web/api-recordings.js, api-takes.js, api-content.js). An answer about where
// the videos would go that cannot be read is null: the page then says so and nothing is sent.
import { api, apiUpload } from '../../../v2/core/dom.js';
import { sentName } from './list.model.js';

const enc = encodeURIComponent;
const soft = (answer) => answer.catch(() => null);

export const addCalls = Object.freeze({
  /** For a recording that is not there yet, and who reads its words: { ...truth, reader }. */
  truth: () => soft(api('GET', '/api/recordings/truth')),
  truthOf: (id) => soft(api('GET', `/api/content/${enc(id)}/record-truth`)),
  /** The names of the takes the video has. */
  takes: async (id) => (await api('GET', `/api/content/${enc(id)}/takes`)).takes.map((t) => t.name ?? ''),
  /** A new recording that is edited from all its takes. */
  create: (title) => api('POST', '/api/recordings', { firstEdit: 'all', ...(title ? { title } : {}) }),
  /** Only with his tick: `consent` is true or uploadRecording did not come this far. */
  upload: (id, file, { consent, truthKey, reader, onProgress, signal }) => {
    const q = new URLSearchParams({ kind: 'take_video', content_id: id, usage_rights: 'owned', ...(consent === true ? { voice_consent: '1' } : {}), truth_key: truthKey, ...(reader ? { reader } : {}), filename: sentName(file) });
    return apiUpload(`/api/assets?${q}`, file, { headers: { 'Content-Type': file.type || 'application/octet-stream' }, onProgress, signal });
  },
  /** Takes back a recording that got no file. */
  drop: (id) => api('DELETE', `/api/recordings/${enc(id)}`),
  /** The app listens to the takes now, not two minutes after the last one. */
  start: (id) => api('POST', `/api/content/${enc(id)}/takes/start`, {}),
});
