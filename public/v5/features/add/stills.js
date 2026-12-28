// UI3: a small picture and the length of a video file, read by this browser from the laptop's own disk. Nothing is sent. One file after the
// other: ten 4K videos opened at once would stop the page. A file this browser cannot show (some phones film in HEVC) gives picture ''.
const WAIT_MS = 10_000;
const HIGH = 168; // three times the print on the page

/** Resolves when `name` happens to the video; rejects when it cannot be shown, or takes too long. */
function when(video, name) {
  const heard = new AbortController();
  return new Promise((resolve, reject) => {
    video.addEventListener(name, resolve, { signal: heard.signal });
    video.addEventListener('error', () => reject(new Error('cannot be shown')), { signal: heard.signal });
    setTimeout(() => reject(new Error('takes too long')), WAIT_MS);
  }).finally(() => heard.abort());
}

/** The picture at its first second (a video of less: at its middle), as the address of a small JPEG. */
async function pictureOf(video, seconds, doc) {
  const there = when(video, 'seeked');
  video.currentTime = Math.min(1, (seconds ?? 2) / 2);
  await there;
  const canvas = doc.createElement('canvas');
  canvas.height = HIGH;
  canvas.width = Math.max(1, Math.round((HIGH * video.videoWidth) / video.videoHeight));
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  const jpeg = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/jpeg', 0.8); });
  return jpeg ? URL.createObjectURL(jpeg) : '';
}

/** { look(file) -> { seconds | null, picture: address | '' }, free(address), destroy() }: every address is let go in the end. */
export function createStills(doc = document) {
  const open = new Set();
  let line = Promise.resolve();
  let closed = false;

  async function read(file) {
    if (closed) return { seconds: null, picture: '' };
    const video = doc.createElement('video');
    const src = URL.createObjectURL(file);
    let seconds = null;
    let picture = '';
    try {
      const known = when(video, 'loadedmetadata');
      Object.assign(video, { muted: true, playsInline: true, preload: 'auto', src });
      await known;
      seconds = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
      if (video.videoWidth > 0) picture = await pictureOf(video, seconds, doc);
    } catch { /* no picture: the row says that this browser cannot show it */ } finally {
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(src);
    }
    if (picture) open.add(picture);
    return { seconds, picture };
  }
  const free = (url) => { URL.revokeObjectURL(url); open.delete(url); };

  return Object.freeze({
    look(file) { const mine = line.then(() => read(file)); line = mine; return mine; },
    free,
    destroy() { closed = true; for (const url of [...open]) free(url); },
  });
}
