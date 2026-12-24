// UI3 step 6: how a take is saved. A camera take is a take_video through the Edit screen's own upload. A voice-only take is a narration: the
// older recorder's call (public/js/views/presenter.js upload()), kind audio_narration. voice_consent comes only from his own tick.
import { editApi } from '../edit/edit.api.js';

export const recordApi = (api) => Object.freeze({
  upload: editApi(api).upload,
  uploadNarration: (id, file, { consent = false } = {}) => {
    const q = new URLSearchParams({ kind: 'audio_narration', usage_rights: 'owned', ...(consent === true ? { voice_consent: '1' } : {}), filename: file.name, content_id: id });
    return api('POST', `/api/assets?${q}`, file, { raw: true, headers: { 'Content-Type': file.type || 'application/octet-stream' } });
  },
});
