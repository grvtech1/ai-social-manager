// UI3 step 6: the real browser parts behind the small adapters the session takes (capture.session.js). Browser only; the browser test
// (test/v5-record-browser.test.js) runs it with fake devices. Nothing here sends anything anywhere: a recording stays in this browser until he
// presses Use this take.
import { levelOf } from './capture.model.js';

const VIDEO_TYPES = Object.freeze(['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']);
const AUDIO_TYPES = Object.freeze(['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']);
const noMedia = () => Object.assign(new Error('This browser cannot record from the page'), { code: 'no_media' });
const pickType = (list) => list.find((t) => globalThis.MediaRecorder?.isTypeSupported?.(t)) ?? '';
const exact = (id) => (id ? { deviceId: { exact: id } } : {});

const lists = (all) => ({
  mics: all.filter((d) => d.kind === 'audioinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` })),
  cams: all.filter((d) => d.kind === 'videoinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` })),
});

export const devices = Object.freeze({
  async open({ source, micId, camId }) {
    const md = globalThis.navigator?.mediaDevices;
    if (!md?.getUserMedia || typeof globalThis.MediaRecorder === 'undefined') throw noMedia();
    const camera = source === 'camera';
    const stream = await md.getUserMedia({
      audio: { ...exact(micId), echoCancellation: true, noiseSuppression: true },
      video: camera ? { ...exact(camId), width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } } : false,
    });
    const found = lists(await md.enumerateDevices().catch(() => []));
    const used = (kind) => stream[kind]()[0]?.getSettings?.().deviceId ?? '';
    return { stream, ...found, micId: used('getAudioTracks'), camId: camera ? used('getVideoTracks') : '' };
  },
  close(stream) {
    for (const t of stream.getTracks()) t.stop();
  },
});

export const recorder = Object.freeze({
  start(stream, { onPiece } = {}) {
    const picture = stream.getVideoTracks().length > 0;
    const mime = pickType(picture ? VIDEO_TYPES : AUDIO_TYPES);
    const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), ...(picture ? { videoBitsPerSecond: 8_000_000 } : {}), audioBitsPerSecond: 128_000 });
    const chunks = [];
    let size = 0;
    let onError = () => {};
    rec.ondataavailable = (ev) => { if (ev.data?.size) { chunks.push(ev.data); size += ev.data.size; onPiece?.(ev.data, chunks.length - 1); } };
    rec.onerror = (ev) => onError(ev.error ?? new Error('recorder'));
    // A microphone or camera pulled out in the middle ends its track: the take so far is kept and the screen says what happened.
    const gone = () => onError('unplugged');
    const tracks = stream.getTracks();
    for (const t of tracks) t.addEventListener('ended', gone);
    // A recorder the browser stopped by itself (a device pulled out) delivers its last piece just before its stop event: wait for that.
    const stopped = new Promise((resolve) => rec.addEventListener('stop', resolve, { once: true }));
    rec.start(1000);
    return {
      onError: (fn) => { onError = fn; },
      bytes: () => size, // the pieces arrive every second (start(1000)), so the size is known while recording
      stop: () => new Promise((resolve) => {
        for (const t of tracks) t.removeEventListener('ended', gone);
        const type = rec.mimeType || mime || (picture ? 'video/webm' : 'audio/webm'); // what the browser really wrote (Safari writes mp4)
        const done = () => resolve({ blob: new Blob(chunks, { type }), mime: type });
        if (rec.state === 'inactive') {
          let timer;
          Promise.race([stopped, new Promise((r) => { timer = setTimeout(r, 1500); })]).then(() => { clearTimeout(timer); done(); });
          return;
        }
        rec.onstop = done;
        rec.stop();
      }),
    };
  },
});

export const meter = Object.freeze({
  attach(stream, onLevel) {
    const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!AC || !stream.getAudioTracks().length) return () => {};
    const ctx = new AC();
    const source = ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    const timer = setInterval(() => { analyser.getByteTimeDomainData(data); onLevel(levelOf(data)); }, 100);
    return () => { clearInterval(timer); try { source.disconnect(); } catch { /* already gone */ } ctx.close?.().catch?.(() => {}); };
  },
});

export const timers = Object.freeze({ setInterval: (fn, ms) => setInterval(fn, ms), clearInterval: (id) => clearInterval(id) });
export const wakeRequest = () => globalThis.navigator?.wakeLock?.request?.('screen') ?? null;
export const prefersLessMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;

/** Full screen for one element. supported() is false where the browser has none. */
export const fullscreen = Object.freeze({
  supported: () => Boolean(document.fullscreenEnabled),
  active: () => Boolean(document.fullscreenElement),
  toggle: (el) => (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen()),
});
