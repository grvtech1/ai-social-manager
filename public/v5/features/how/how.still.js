// The still of him that stands in the drawing: his photo, or a frame read in this browser from the very clip that will be
// used. Every address is this app's own; nothing is sent anywhere. Browser only.
const WAIT_MS = 8000;
const WIDE = 720; // a drawing needs no more

/** The picture at `url` with its own size, or null when it cannot be read. */
const picture = (url, doc) => new Promise((resolve) => {
  const img = new doc.defaultView.Image();
  img.onload = () => resolve(img.naturalWidth ? Object.freeze({ url, w: img.naturalWidth, h: img.naturalHeight }) : null);
  img.onerror = () => resolve(null);
  img.src = url;
});

/** One frame of the clip, about a second in, or null. */
const frameOf = (url, doc) => new Promise((resolve) => {
  const video = doc.createElement('video');
  let timer = null;
  const done = (still) => {
    clearTimeout(timer);
    video.removeAttribute('src');
    video.load(); // let the file go
    resolve(still);
  };
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.onloadeddata = () => { video.currentTime = Math.min(1, (video.duration || 2) / 2); };
  video.onseeked = () => {
    const scale = Math.min(1, WIDE / (video.videoWidth || WIDE));
    const canvas = doc.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    if (!canvas.width || !canvas.height) { done(null); return; }
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    done(Object.freeze({ url: canvas.toDataURL('image/jpeg', 0.85), w: canvas.width, h: canvas.height }));
  };
  video.onerror = () => done(null);
  timer = setTimeout(() => done(null), WAIT_MS);
  video.src = url;
});

/** The still for one choice of presenter, or null (then a drawn figure stands in). */
export async function stillOf(screen, mode, doc) {
  const file = screen.files[mode];
  if (mode === 'photo') return file ? picture(file.url, doc) : null;
  return (mode === 'camera' || mode === 'avatar') && file ? frameOf(file.url, doc) : null;
}

/**
 * This video's own first frame, for the drawing when the chosen presenter has no file: of the made video, else of the first
 * take that has stills (`takes()` asks for them only then), else null. `detail` = GET /api/content/:id.
 */
export async function ownFrame(detail, takes, doc) {
  const made = detail?.urls?.video;
  if (made) return frameOf(made, doc);
  const answer = await takes().catch(() => null);
  const take = (answer?.takes ?? []).find((t) => t.measured === true);
  return take ? picture(`/api/takes/${encodeURIComponent(take.id)}/frame?t=0.5`, doc) : null;
}
