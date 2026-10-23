// Laptop screen recorder (screen tutorial mode, docs/SCREEN-TUTORIAL.md): records the screen in the browser while the
// app notes where the mouse is and where he clicks (src/media/cursor-track.js), then uploads it as a screen
// recording. The server turns it into a plain mp4, keeps the clicks for the zoom, and scans it for private details.
//
// Usage: openScreenRecorder({ contentId, onUploaded })
import { api, act, html, modal, toast } from '../lib.js';

// A recording stops by itself after this long (the cursor tracker on the PC stops at the same time).
const MAX_RECORDING_MS = 10 * 60_000;

/**
 * The best format this browser can record: H.264 mp4 first, then webm (VP9, VP8). The server converts any of them
 * to a plain mp4. Null when the browser cannot record.
 */
export function pickMimeType() {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates = ['video/mp4;codecs=avc1', 'video/mp4;codecs=h264', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
}

function uploadRecording(blob, { contentId, trackId, recStart, surface }) {
  const ext = blob.type?.includes('mp4') ? 'mp4' : 'webm';
  const params = new URLSearchParams({
    kind: 'screen_recording',
    usage_rights: 'owned',
    filename: `screen-recording.${ext}`,
    via: 'recorder',
    ...(contentId ? { content_id: contentId } : {}),
    ...(trackId ? { track: trackId, rec_start: String(recStart), surface } : {}),
  });
  return api('POST', `/api/assets?${params}`, blob, { raw: true, headers: { 'Content-Type': blob.type || 'video/webm' } });
}

/** Open the recorder. `onUploaded(asset)` runs after the recording is saved. */
export function openScreenRecorder({ contentId = null, onUploaded = null } = {}) {
  const mimeType = pickMimeType();
  if (!mimeType || typeof navigator.mediaDevices?.getDisplayMedia !== 'function') {
    toast('This browser cannot record the screen');
    return;
  }
  let rec = null;
  let stream = null;
  let chunks = [];
  let blob = null;
  let trackId = null;
  let recStart = 0;
  let surface = 'monitor';
  let limit = null;
  let closed = false;
  let uploaded = false;

  const stopStream = () => {
    clearTimeout(limit);
    if (rec?.state === 'recording') rec.stop();
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  };

  const close = modal('Record laptop screen', html`
    <p class="small muted">Press Start, then choose <strong>Entire screen</strong>: the zoom follows your mouse only on a whole screen. Recording stops by itself after 10 minutes.</p>
    <p class="small muted" data-status></p>
    <div class="row">
      <button class="btn primary" data-start type="button">● Start recording</button>
      <button class="btn" data-stop type="button" hidden>■ Stop</button>
    </div>
    <div data-preview hidden><video class="rec-preview" controls playsinline></video></div>
    <button class="btn primary" data-use type="button" hidden>Use this recording</button>
  `.toString(), {
    onClose() {
      closed = true;
      stopStream();
      // Closed without saving: the PC stops noting the mouse now (the upload stops it otherwise).
      if (trackId && !uploaded) api('POST', '/api/screen-record/stop', { trackId }).catch(() => {});
    },
    onMount(root) {
      const status = (msg) => { root.querySelector('[data-status]').textContent = msg; };
      const startBtn = root.querySelector('[data-start]');
      const stopBtn = root.querySelector('[data-stop]');
      const useBtn = root.querySelector('[data-use]');

      async function start() {
        chunks = [];
        blob = null;
        trackId = null;
        recStart = 0;
        status('Choose what to share…');
        try {
          stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'monitor', frameRate: 30 }, audio: false });
        } catch {
          status('Screen sharing was cancelled.');
          return;
        }
        if (closed) return stopStream();
        const track = stream.getVideoTracks()[0];
        surface = track?.getSettings?.().displaySurface === 'monitor' ? 'monitor' : 'window';
        // The PC notes the mouse only for a whole screen (a window's position on the screen is not known).
        if (surface === 'monitor') {
          try {
            ({ trackId } = await api('POST', '/api/screen-record/start', {}));
          } catch {
            trackId = null; // the recording still works; the zoom follows what changes on screen instead
          }
        }
        rec = new MediaRecorder(stream, { mimeType });
        // The clicks are timed from the moment recording really starts.
        rec.onstart = () => { recStart = Date.now(); };
        rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
        rec.onstop = () => {
          blob = new Blob(chunks, { type: mimeType });
          root.querySelector('video.rec-preview').src = URL.createObjectURL(blob);
          root.querySelector('[data-preview]').hidden = false;
          useBtn.hidden = false;
          startBtn.hidden = false;
          stopBtn.hidden = true;
          status('Stopped. Watch it, then press "Use this recording".');
        };
        // The browser's own "Stop sharing" bar ends it too.
        track?.addEventListener('ended', () => stopStream());
        rec.start(1000);
        limit = setTimeout(() => { status('10 minutes: stopped.'); stopStream(); }, MAX_RECORDING_MS);
        startBtn.hidden = true;
        stopBtn.hidden = false;
        useBtn.hidden = true;
        status(surface === 'monitor' ? 'Recording your screen…' : 'Recording (a window or tab: the zoom will not follow your mouse)…');
      }

      startBtn.addEventListener('click', () => start().catch((err) => status(`Could not record: ${err.message}`)));
      stopBtn.addEventListener('click', () => { status('Stopping…'); stopStream(); });
      useBtn.addEventListener('click', () => {
        if (!blob) return;
        act(useBtn, async () => {
          status('Uploading…');
          const asset = await uploadRecording(blob, { contentId, trackId, recStart, surface });
          uploaded = true;
          close();
          onUploaded?.(asset);
        });
      });
    },
  });
}
