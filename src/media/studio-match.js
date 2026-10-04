// Matching you to the studio. A person cut out of a bright room and laid over a dark studio
// looks pasted on: flat, too bright, the wrong colour, and softer than a studio shot would be.
// The match grades you as the studio's own light would: your measured shadows, mid-tones and
// highlights are moved to where they sit under a lamp in a dark room; shadows take the room's
// cool tone; the lamp side is a little warmer than the far side; the blurred room wraps over
// your outline; the picture is sharpened and given a fine grain shared with the room.
// Only tone, colour and light change: your face, expression and lip movement are as recorded.

export const STUDIO_MATCH = Object.freeze({
  // Where your tones sit in the studio (0 = black, 1 = white).
  tone: Object.freeze({ shadows: 0.06, mids: 0.4, highlights: 0.81, white: 0.92 }),
  // How far a tone may be moved from where it was recorded: a clip is graded, never rebuilt.
  limits: Object.freeze({ midLift: 0.12, midDrop: 0.15, highLift: 0.05, highDrop: 0.2 }),
  // Towards the room's cool light, highlights most: a warm wall behind you tints hair and forehead yellow.
  balance: 'colorbalance=rs=-0.05:bs=0.06:rm=-0.025:bm=0.035:rh=-0.04:bh=0.05',
  saturation: 0.84,
  sharpen: 'cas=0.5',
  light: 0.28, // strength of the lamp-side / far-side light (0.4 turned hair and cheek orange)
  wrap: 0.75, // how much of the blurred room lies over your outline (it also hides a bright wall's rim)
  wrapBlur: 4, // width of that outline band (blur of the quarter-size matte; about 16 px of the picture)
  wrapGain: 3, // how fast the band reaches full strength going outwards
  wrapShade: 0.6, // the room's brightness in that band: an edge in a dark studio falls off, it does not glow
  grain: 5,
});

const MIN_STEP = 0.05; // measured tones closer together than this are not a usable measurement
const FALLBACK_CURVE = "curves=master='0/0 0.25/0.2 0.5/0.47 0.75/0.74 1/0.95'";
const r3 = (v) => Math.round(v * 1000) / 1000;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * The tone curve that takes your measured shadows, mid-tones and highlights (0-255) to the
 * studio's. Shadows are never lifted, and mid-tones and highlights move only within limits;
 * without a usable measurement a gentle fixed curve is used.
 */
export function toneCurve(tones) {
  const [s, m, h] = [tones?.shadows, tones?.mids, tones?.highlights].map((v) => (Number.isFinite(v) ? r3(v / 255) : Number.NaN));
  const usable = [s, m, h].every(Number.isFinite) && s >= 0.01 && m - s >= MIN_STEP && h - m >= MIN_STEP && h <= 0.99;
  if (!usable) return FALLBACK_CURVE;
  const { tone, limits } = STUDIO_MATCH;
  const ys = Math.min(tone.shadows, s);
  const ym = Math.max(ys + MIN_STEP, clamp(tone.mids, m - limits.midDrop, m + limits.midLift));
  const yh = Math.max(ym + MIN_STEP, clamp(tone.highlights, h - limits.highDrop, h + limits.highLift));
  const white = Math.min(1, Math.max(yh + 0.03, tone.white));
  const points = [[0, 0], [s, ys], [m, ym], [h, yh], [1, white]];
  return `curves=master='${points.map(([x, y]) => `${r3(x)}/${r3(y)}`).join(' ')}'`;
}

/**
 * The studio's light as a soft-light layer over you: warm from the lamp (left of the backdrop),
 * cool from the room on the far side, and falling off towards the bottom of the frame.
 * Mid-grey leaves the picture unchanged.
 */
export function studioLightSvg(width, height) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs>
<linearGradient id="side" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffb46a"/><stop offset="0.45" stop-color="#808080"/><stop offset="1" stop-color="#3a4a78"/></linearGradient>
<linearGradient id="fall" x1="0" y1="0" x2="0" y2="1"><stop offset="0.55" stop-color="#808080" stop-opacity="0"/><stop offset="1" stop-color="#303030" stop-opacity="0.9"/></linearGradient></defs>
<rect width="${width}" height="${height}" fill="url(#side)"/><rect width="${width}" height="${height}" fill="url(#fall)"/></svg>`;
}

/** Everything the compositor needs to match a person with these measured tones to the studio. */
export function matchPlan(tones) {
  return {
    yuv: `${STUDIO_MATCH.sharpen},eq=saturation=${STUDIO_MATCH.saturation}`,
    rgb: `${toneCurve(tones)},${STUDIO_MATCH.balance}`,
    light: STUDIO_MATCH.light,
    wrap: STUDIO_MATCH.wrap,
    wrapBlur: STUDIO_MATCH.wrapBlur,
    wrapGain: STUDIO_MATCH.wrapGain,
    wrapShade: STUDIO_MATCH.wrapShade,
    grain: STUDIO_MATCH.grain,
  };
}
