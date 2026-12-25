// Block: a real page on the light paper desk. The whole page lies behind, calm and slightly soft; the passage lies on it on
// its own paper with a torn-clean edge and a soft shadow, tipped a little in depth, coming closer very slowly. Words are
// the page's own pixels, printed in full from the first frame. All sizes are px of a 1080 x 1920 picture.

const DEPTH = 2400; // the eye's distance from the desk
const BACK_WIDTH = 1240;
const BACK_HEIGHT_MOST = 2600; // more of a tall page than this is never seen, and would not fit a texture
const COVER = Object.freeze({ top: 220, bottom: 1420 }); // a page shorter than the picture lies from here to there at least
// A page with rows enough reaches `spare` px past the picture, so its torn edge never shows; `scaled` is the height a whole
// page is enlarged to for that (more than the picture: a sheet tipped back looks shorter).
const FILL = Object.freeze({ h: 1920, spare: 30, scaled: 2100 });

/** 3x3 (rows) for a flat sheet: its own centred px -> screen, turned, tipped back and pushed. */
function sheetToScreen({ x, y, turn, tilt, zoom }) {
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const [ct, st] = [Math.cos(tilt), Math.sin(tilt)];
  const w = [(-s * st) / DEPTH, (-c * st) / DEPTH, 1];
  return [
    [x * w[0] + zoom * c, x * w[1] - zoom * s, x],
    [y * w[0] + zoom * s * ct, y * w[1] + zoom * c * ct, y],
    w,
  ];
}

function inverse([[a, b, c], [d, e, f], [g, h, i]]) {
  const [A, B, C] = [e * i - f * h, f * g - d * i, d * h - e * g];
  const det = a * A + b * B + c * C;
  return [[A, c * h - b * i, b * f - c * e], [B, a * i - c * g, c * d - a * f], [C, b * g - a * h, a * e - b * d]].map((row) => row.map((v) => v / det));
}

/** The matrix that takes a screen point to px of a sheet of `size` lying at `pose`, column by column for the shader. */
function screenToSheet(size, pose) {
  const [r0, r1, r2] = inverse(sheetToScreen(pose));
  const half = [size.w / 2, size.h / 2];
  const rows = [r0.map((v, i) => v + half[0] * r2[i]), r1.map((v, i) => v + half[1] * r2[i]), r2];
  return new Float32Array([0, 1, 2].flatMap((col) => rows.map((row) => row[col])));
}

/** Where a point of the sheet is on the screen (for checks). */
export function onScreen(sheet, pose, [u, v]) {
  const m = sheetToScreen(pose);
  const [x, y, w] = m.map((row) => row[0] * (u - sheet.w / 2) + row[1] * (v - sheet.h / 2) + row[2]);
  return [x / w, y / w];
}

/** The part of the whole page that lies behind: its scale, and the stretch of a tall page around the passage. */
function behind(page) {
  const most = 0.9 * page.scale; // never larger than the passage in front
  const wide = Math.min(BACK_WIDTH / page.width, most);
  const filling = FILL.scaled / page.height; // the scale at which the whole page just fills the picture
  const scale = filling > wide && filling <= most ? filling : wide;
  const h = Math.min(page.height, BACK_HEIGHT_MOST / scale);
  const y = Math.min(Math.max(0, page.passage.y + page.passage.h / 2 - h / 2), page.height - h);
  return { scale, y, h, size: { w: page.width * scale, h: h * scale } };
}

/**
 * Both sheets on frame k of the part. page: scene.page. The push runs over the whole time on screen; the page behind moves
 * less than the passage, which gives the depth.
 */
export function pageAt(page, k) {
  const share = Math.min(1, Math.max(0, (k - page.at) / Math.max(1, page.frames - 1)));
  const { x, y, turn, tilt, push } = page.pose;
  const zoom = 1 + push * share;
  const { scale, y: top, h, size: back } = behind(page);
  const passageY = (page.passage.y + page.passage.h / 2 - top) * scale;
  const passageX = (page.passage.x + page.passage.w / 2) * scale;
  const slow = 1 + push * share * 0.45;
  // The passage lies behind itself, but no desk shows where the page has rows to cover it: a page with rows enough runs
  // past the top and the bottom of the picture, a shorter one at least does not leave half the desk bare.
  const half = back.h / 2;
  const aligned = y + (half - passageY) * slow;
  const within = (low, high) => Math.min(Math.max(aligned, low), high);
  // where the tipped, turned sheet's inner corners lie from its centre
  const at = (u, v) => onScreen(back, { x: 0, y: 0, turn: -turn * 0.5, tilt, zoom: slow }, [u, v])[1];
  const low = FILL.h + FILL.spare - Math.min(at(0, back.h), at(back.w, back.h));
  const high = -FILL.spare - Math.max(at(0, 0), at(back.w, 0));
  let centre = aligned;
  if (low <= high) centre = within(low, high);
  else if (back.h >= COVER.bottom - COVER.top) centre = within(COVER.bottom - half, COVER.top + half);
  const backPose = { x: x + (back.w / 2 - passageX) * 0.4, y: centre, turn: -turn * 0.5, tilt, zoom: slow };
  return {
    sheet: screenToSheet(page.sheet, { x, y, turn, tilt, zoom }),
    back: screenToSheet(back, backPose),
    backSize: back,
    backPose,
    window: { y: top, h },
    pose: { x, y, turn, tilt, zoom },
  };
}

/** The lightness of the page's own paper around the passage, 0..255 (ink is the darker part, so the 80th percentile). */
function paperLightness(source, box, canvas) {
  const probe = canvas(64, 64);
  probe.drawImage(source, box.x, box.y, box.w, box.h, 0, 0, 64, 64);
  const { data } = probe.getImageData(0, 0, 64, 64);
  const light = Array.from({ length: 4096 }, (_, i) => 0.2126 * data[4 * i] + 0.7152 * data[4 * i + 1] + 0.0722 * data[4 * i + 2]);
  return light.sort((a, b) => a - b)[Math.floor(light.length * 0.8)];
}

/**
 * The two pictures of a page close-up, drawn once: the passage's pieces on white, and the whole page made soft.
 * canvas(w, h): a new 2D context. `detail`: canvas px per sheet px.
 */
export function paintPage(source, page, { canvas, detail }) {
  const light = paperLightness(source, page.passage, canvas);
  const whiten = light > 128 ? `brightness(${(1.025 * 255) / light})` : 'none';
  const cutOut = (filter) => {
    const made = canvas(Math.ceil(page.sheet.w * detail), Math.ceil(page.sheet.h * detail));
    made.fillStyle = light > 128 ? '#fff' : `rgb(${light}, ${light}, ${light})`;
    made.fillRect(0, 0, made.canvas.width, made.canvas.height);
    Object.assign(made, { imageSmoothingEnabled: true, imageSmoothingQuality: 'high', filter, globalCompositeOperation: light > 128 ? 'darken' : 'source-over' });
    for (const { from, to } of page.tiles) {
      made.drawImage(source, from.x, from.y, from.w, from.h, to.x * detail, to.y * detail, to.w * detail, to.h * detail);
    }
    return made;
  };
  // A screen capture smooths letters with coloured fringes, ugly when enlarged. So colour is taken from a soft copy,
  // where the fringes cancel out, and light from the sharp one. Real colours (a link) stay.
  const sheet = cutOut(`blur(${(2.2 * detail).toFixed(1)}px) ${whiten === 'none' ? '' : whiten}`);
  Object.assign(sheet, { filter: 'none', globalCompositeOperation: 'luminosity' });
  sheet.drawImage(cutOut(whiten).canvas, 0, 0);
  const { y, h, size } = behind(page);
  const back = canvas(Math.round(size.w / 2), Math.round(size.h / 2));
  Object.assign(back, { imageSmoothingEnabled: true, imageSmoothingQuality: 'high', filter: `blur(1.7px) ${whiten === 'none' ? '' : whiten}` });
  back.drawImage(source, 0, y, page.width, h, 0, 0, back.canvas.width, back.canvas.height);
  return { sheet: sheet.canvas, back: back.canvas };
}

export const pageBlock = Object.freeze({
  id: 'page',
  place: 'page',
  glsl: `
uniform mat3 uSheet, uBack;
uniform vec2 uSheetSize, uBackSize;
uniform sampler2D uSheetTex, uBackTex;
const vec3 DESK = vec3(.902, .867, .800), PAPER = vec3(.985, .966, .922);
vec3 fibres(vec2 p, float amount) {
  float n = (noise(p / 1.6, 3u) - .5) * .9 + (noise(vec2(p.x / 38., p.y / 2.7), 5u) - .5) * .7
    + (noise(vec2(p.x / 2.7, p.y / 41.), 7u) - .5) * .5 + (noise(p / 190., 9u) - .5) * 1.4;
  return vec3(1. + n * amount);
}
float outside(vec2 q, vec2 size) { vec2 d = abs(q - size * .5) - size * .5; return length(max(d, 0.)) + min(max(d.x, d.y), 0.); }
/** A sheet on what lies below: its shadow, its slightly uneven edge, a light lip on top and a dark one underneath. */
vec3 laid(vec3 below, vec3 face, vec2 q, vec2 size, float lift, uint seed) {
  float soft = outside(q - vec2(.6, 1.) * lift, size), near = outside(q - vec2(2., 5.), size);
  below *= 1. - .2 * (1. - smoothstep(-lift, lift * 2.4, soft)) - .16 * (1. - smoothstep(-2., 9., near));
  float d = outside(q, size) + (noise(q / 7., seed) - .5) * 2.6 + (noise(q / 34., seed + 1u) - .5) * 2.4;
  float edge = max(fwidth(d), 1e-3);
  float rim = smoothstep(-4.5, -1., d);
  face += rim * .035 * (q.y < size.y * .5 ? 1. : -1.6);
  return mix(below, face, clamp(.5 - d / edge, 0., 1.));
}
vec3 onDesk(vec2 p) {
  vec3 colour = DESK * fibres(p, .045) * mix(1.045, .93, smoothstep(0., 2100., length(p - vec2(150., 120.))));
  vec3 h = uBack * vec3(p, 1.);
  vec2 b = h.xy / h.z;
  vec3 page = mix(texture(uBackTex, b / uBackSize).rgb, vec3(1.), .16) * PAPER * .955 * fibres(b + 900., .03);
  // where the captions stand (from about 1240 down) a soft veil of paper calms the text behind: a band with no edge
  page = mix(page, PAPER * .955, .55 * smoothstep(1180., 1300., p.y) * (1. - smoothstep(1540., 1680., p.y)));
  colour = laid(colour, page, b, uBackSize, 9., 21u);
  h = uSheet * vec3(p, 1.);
  vec2 s = h.xy / h.z;
  vec3 passage = texture(uSheetTex, s / uSheetSize).rgb * PAPER * fibres(s + 3000., .035) * inkThrough(s);
  return laid(colour, passage, s, uSheetSize, 26., 31u);
}`,
});
