// A made-up room and a drawn man, for the pictures of what goes behind him.
// A made-up outline of a seated man for the tests of what goes behind him: his head, and everything under his chin.
export const HIM = Object.freeze([Object.freeze({ x: 315, y: 520, w: 450, h: 560 }), Object.freeze({ x: 0, y: 1080, w: 1080, h: 840 })]);

/** A drawn cut-out of the man at width x height, one byte a pixel: 255 inside the outline, soft for 24 px at its edge. */
export function drawnHim(depth, outline, width, height) {
  const scale = 1080 / width;
  return Uint8Array.from({ length: width * height }, (_, i) => {
    const inside = depth(outline, ((i % width) + 0.5) * scale, (Math.floor(i / width) + 0.5) * scale);
    return Math.round(255 * Math.min(1, Math.max(0, inside / 24 + 0.5)));
  });
}

/**
 * In the page: { camera, wall, him } at width x height. The wall is warm plaster, lighter on the left, with a shelf; the
 * man is a plain drawn figure on the outline, with stripes so that a changed pixel shows.
 */
export const ROOM = `window.room = async (width, height, outline) => {
  const { depth } = await import('/fx/core/outline.js');
  const him = { data: (${drawnHim})(depth, outline, width, height), width, height };
  const scale = 1080 / width;
  const plaster = (x, y) => {
    const [px, py] = [x * scale, y * scale];
    const light = 1.12 - 0.3 * (px / 1080) + 0.05 * Math.sin(px * 0.11) * Math.sin(py * 0.13);
    const shelf = py > 640 && py < 676 ? 0.62 : 1;
    return [214, 188, 150].map((v) => Math.min(255, Math.round(v * light * shelf)));
  };
  const figure = (x, y) => {
    const [px, py] = [x * scale, y * scale];
    if (py > outline[1].y) return (Math.floor(px / 40) % 2 ? [52, 92, 120] : [44, 78, 104]);
    return Math.hypot(px - 540, (py - outline[0].y) * 1.4) < 260 ? [38, 28, 24] : [176, 128, 100];
  };
  const wall = window.picture(width, height, (u, v, x, y) => plaster(x, y));
  const camera = window.picture(width, height, (u, v, x, y) => {
    const share = him.data[y * width + x] / 255;
    const [a, b] = [plaster(x, y), figure(x, y)];
    return a.map((v2, i) => Math.round(v2 * (1 - share) + b[i] * share));
  });
  return { camera, wall, him };
};`;
