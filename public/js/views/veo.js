// AI clips from Google Veo 3.1, made in Flow or the Gemini app (your Google AI Pro plan) and
// brought in here: copy the prompt, generate it in the aspect the prompt names, download, upload
// here. The clip plays in the half under your face while you keep talking, tagged "AI-generated",
// and the YouTube and Instagram AI labels switch on automatically. A demo point always shows the
// real thing.
import { api, act, html, modal, toast } from '../lib.js';

async function uploadAiClip(file, contentId) {
  const ext = (file.name.split('.').pop() || 'mp4').toLowerCase();
  const q = new URLSearchParams({ kind: 'ai_video', usage_rights: 'owned', rules_ok: '1', generator: 'Google Veo 3.1', filename: file.name || `veo-clip.${ext}`, content_id: contentId });
  return api('POST', `/api/assets?${q}`, file, { raw: true, headers: { 'Content-Type': file.type || 'video/mp4' } });
}

async function copyText(text, textarea) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Clipboard blocked: select the text so Ctrl+C works.
    textarea.focus();
    textarea.select();
    throw new Error('Press Ctrl+C to copy the selected prompt');
  }
}

export function openVeoClip(item, d, scene, done) {
  const n = d.scenes.findIndex((s) => s.id === scene.id) + 1;
  const earlier = d.files.ai ?? [];
  const close = modal('AI clip for this point (Google Veo)', html`
    <p class="small"><strong>Point ${n}</strong> <span class="badge">${scene.role}</span> ${scene.onScreen}<span class="help">${scene.narration}</span></p>
    <ol class="small">
      <li>Copy the prompt. Make it one concrete shot if you like ("hands slide a credit card towards a laptop at a café table…").</li>
      <li>Open Flow. ${d.veo.settings}. Paste the prompt and check the account's current allowance before generating.</li>
      <li>Download the MP4 and add it below. It plays in the half under your face while you keep talking, tagged "AI-generated".</li>
    </ol>
    <label class="field"><span>Prompt for Veo</span><textarea name="prompt" rows="14">${scene.veoPrompt}</textarea></label>
    <div class="row"><button class="btn" data-copy type="button">Copy prompt</button><a class="btn" href="${d.veo.flowUrl}" target="_blank" rel="noopener noreferrer">Open Flow ↗</a></div>
    <label class="field"><span>The clip you downloaded (.mp4)</span><input type="file" name="aiFile" accept=".mp4,.mov,.webm"></label>
    ${earlier.length ? html`<label class="field"><span>…or use a clip you added before</span><select name="earlier"><option value="">—</option>${earlier.map((a) => html`<option value="${a.id}">${a.original_name}</option>`)}</select></label>` : ''}
    <label class="check field small"><input type="checkbox" name="rules"><span>I made this clip. It shows no real or famous people, no logos or brands, and no real app screens.</span></label>
    <p class="small muted">Labelled "AI-generated" on screen, and the YouTube and Instagram AI labels turn on for this video. A demo point must show the real thing, so it cannot use an AI clip.</p>
    <button class="btn primary" data-save type="button">Use this clip</button>`.toString(), {
    wide: true,
    onMount: (root) => {
      const prompt = root.querySelector('[name=prompt]');
      root.querySelector('[data-copy]').onclick = (e) => act(e.target, () => copyText(prompt.value, prompt), 'Prompt copied — paste it into Flow');
      root.querySelector('[data-save]').onclick = (e) => act(e.target, async () => {
        const file = root.querySelector('[name=aiFile]').files[0];
        const reuse = root.querySelector('[name=earlier]')?.value || null;
        if (!file && !reuse) throw new Error('Add the clip you downloaded from Flow');
        if (!root.querySelector('[name=rules]').checked) throw new Error('Confirm the clip shows no real people, brands or app screens');
        const assetId = file ? (await uploadAiClip(file, item.id)).id : reuse;
        const r = await api('POST', `/api/content/${item.id}/clips`, { sceneId: scene.id, kind: 'ai', assetId, prompt: prompt.value });
        toast(r.unchanged ? 'Nothing changed' : r.waitingFor ? `Saved — waiting for ${r.waitingFor}` : 'AI clip added — rendering (labelled as AI)');
        close();
        await done();
      });
    },
  });
}
