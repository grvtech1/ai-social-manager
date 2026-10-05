// Check a test take before recording the real one: lens, light on your face, voice and room,
// and how the phone is set up. The server measures it in seconds; nothing is saved.
import { api, html } from '../lib.js';

const SAMPLE_SECONDS = 5;

/**
 * Send a short clip for checking: a phone file you chose, or a take from the dashboard recorder
 * (`fromRecorder`: the recorder sets the camera itself, so no phone set-up advice comes back).
 */
export function checkTake(file, { name = file.name || 'take.webm', fromRecorder = false } = {}) {
  const q = new URLSearchParams({ filename: name, ...(fromRecorder ? { source: 'recorder' } : {}) });
  return api('POST', `/api/recording/check?${q}`, file, { raw: true, headers: { 'Content-Type': file.type || 'application/octet-stream' } });
}

const sentence = (s) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;

/** The verdict: good to record, or the problems in the order to fix them, each with what to change. */
export function verdictHtml(v) {
  const m = v.measured ?? {};
  const facts = [m.width && m.height ? `${m.width}×${m.height}` : null, m.fps ? `${m.fps} fps` : null, Number.isFinite(m.voiceLufs) ? `voice ${m.voiceLufs} LUFS` : null].filter(Boolean).join(', ');
  if (v.ok) return html`<div class="alert good"><span><strong>Good to record.</strong> Lens, light and sound look right${facts ? ` (${facts})` : ''}.</span></div>`;
  return html`<div class="alert warn"><div><strong>Fix these before the real take${facts ? ` (${facts})` : ''}:</strong><ol class="small">${v.advice.map((a) => html`<li><strong>${sentence(a.issue)}.</strong> ${a.fix}</li>`)}</ol></div></div>`;
}

/** Record a few seconds of the live camera and microphone as a test take. */
export function recordSample(stream, seconds = SAMPLE_SECONDS) {
  return new Promise((resolve, reject) => {
    const type = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const parts = [];
    rec.ondataavailable = (e) => {
      if (e.data.size) parts.push(e.data);
    };
    rec.onerror = (e) => reject(e.error ?? new Error('The test recording failed'));
    rec.onstop = () => resolve(new Blob(parts, { type: 'video/webm' }));
    rec.start();
    setTimeout(() => {
      if (rec.state === 'recording') rec.stop();
    }, seconds * 1000);
  });
}

export { SAMPLE_SECONDS };
