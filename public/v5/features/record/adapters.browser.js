// UI3 step 6: the real browser parts behind the small adapters the session takes (capture.session.js). Browser only; the browser test
// (test/v5-record-browser.test.js) runs it with fake devices. Nothing here sends anything anywhere: a recording stays in this page until he
// presses Use this take.
import { levelOf } from './capture.model.js';

const VIDEO_TYPES = Object.freeze(['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']);
const noMedia = () => Object.assign(new Error('This browser cannot record from the page'), { code: 'no_media' });
const pickType = () => VIDEO_TYPES.find((t) => globalThis.MediaRecorder?.isTypeSupported?.(t)) ?? '';
const exact = (id) => (id ? { deviceId: { exact: id } } : {});
const extras = new WeakMap(); // stream -> its still-picture timer

/**
 * The editor needs a picture in every take, so a voice-only take carries a plain light card as its picture: a canvas stream, redrawn a few
 * times a second so the browser keeps sending frames. No camera is opened.
 */
function addCard(stream) {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  const ctx = canvas.getContext('2d');
  let tick = 0;
  const paint = () => { ctx.fillStyle = tick++ % 2 ? '#FFFDF5' : '#FFFDF4'; ctx.fillRect(0, 0, canvas.width, canvas.height); };
  paint();
  const timer = setInterval(paint, 200);
  const track = canvas.captureStream(5).getVideoTracks()[0];
  if (track) stream.addTrack(track);
  extras.set(stream, timer);
}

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
    try { if (!camera) addCard(stream); } catch (err) { for (const t of stream.getTracks()) t.stop(); throw err; }
    const found = lists(await md.enumerateDevices().catch(() => []));
    const used = (kind) => stream[kind]()[0]?.getSettings?.().deviceId ?? '';
    return { stream, ...found, micId: used('getAudioTracks'), camId: camera ? used('getVideoTracks') : '' };
  },
  close(stream) {
    clearInterval(extras.get(stream));
    for (const t of stream.getTracks()) t.stop();
  },
});

export const recorder = Object.freeze({
  start(stream) {
    const mime = pickType();
    const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 8_000_000, audioBitsPerSecond: 128_000 });
    const chunks = [];
    let onError = () => {};
    rec.ondataavailable = (ev) => { if (ev.data?.size) chunks.push(ev.data); };
    rec.onerror = (ev) => onError(ev.error ?? new Error('recorder'));
    rec.start(1000);
    return {
      onError: (fn) => { onError = fn; },
      stop: () => new Promise((resolve) => {
        const type = rec.mimeType || mime || 'video/webm'; // what the browser really wrote (Safari writes mp4)
        const done = () => resolve({ blob: new Blob(chunks, { type }), mime: type });
        if (rec.state === 'inactive') { done(); return; }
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
