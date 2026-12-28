// A made-up take of nobody: a red head with a green shirt before a wall of plaster, drawn here, and the scan of the face that the app would keep with such a take.
const [W, H] = [1080, 1920];

/** The picture of the take as SVG: `hair` and `face` are the rows of the top and of the middle of the head. The same strokes on every run, lighter on the left. */
export function roomSvg({ hair, face }) {
  let seed = 7;
  const next = (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  const strokes = Array.from({ length: 2600 }, () => `<rect x="${next(W)}" y="${next(H)}" width="${8 + next(60)}" height="${2 + next(5)}" fill="${next(2) ? '#fff' : '#000'}" fill-opacity="0.14"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs><linearGradient id="l"><stop offset="0" stop-color="#c8c4bc"/><stop offset="1" stop-color="#8e8a82"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#l)"/>${strokes}`
    + `<rect x="240" y="${face + 232}" width="600" height="${H - face}" rx="120" fill="#264"/><ellipse cx="540" cy="${face}" rx="170" ry="${face - hair}" fill="#e02020"/></svg>`;
}

/** meta.takeFace of that take (src/media/take-face.js): the face twice a second, its height so that the hair is taken to begin at row `hair`. */
export const scanOf = ({ hair, face, seconds }) => ({ fps: 2, rows: Array.from({ length: Math.floor(seconds * 2) }, (_, i) => [i / 2, 0.05, 0, 0.3, 100, 0.5, face / H, (face - hair) / H / 0.85, 1]) });
