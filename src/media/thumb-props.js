// Topic pictures for the "pro" cover: one simple object that says the topic at a glance, drawn as SVG
// (no logos, no stock art). Each prop is drawn in a 400×400 box at (x, y) and returns its SVG.
// Themes give each topic its own background colours, so a viewer recognises the series on sight.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const FONT = "Inter, 'Noto Sans Devanagari'";

export const THEMES = Object.freeze({
  chat: { inner: '#1D4E89', outer: '#06101F', glow: '#22D3EE' },
  card: { inner: '#4B1D89', outer: '#0D0620', glow: '#F59E0B' },
  paper: { inner: '#7A1414', outer: '#170404', glow: '#FF4D4D' },
  plain: { inner: '#1F2937', outer: '#05070B', glow: '#FFD400' },
});

const SHADOW = '<filter id="psh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="14" stdDeviation="14" flood-color="#000" flood-opacity="0.55"/></filter>';

// A chat window whose older lines fade away: "the AI forgot what you said earlier".
function chat() {
  const lines = [0.95, 0.7, 0.45, 0.22].map((o, i) => `<rect x="${44 + (i % 2) * 24}" y="${118 + i * 52}" width="${250 - (i % 2) * 60}" height="26" rx="13" fill="#9CA3AF" opacity="${o}"/>`).join('');
  return `<g filter="url(#psh)"><rect x="0" y="0" width="400" height="360" rx="34" fill="#FFFFFF"/>`
    + `<rect x="0" y="0" width="400" height="78" rx="34" fill="#10A37F"/><rect x="0" y="44" width="400" height="34" fill="#10A37F"/>`
    + `<text x="34" y="54" font-family="${FONT}" font-size="34" font-weight="800" fill="#FFFFFF">AI chat</text>`
    + `${lines}<rect x="150" y="300" width="216" height="34" rx="17" fill="#2563EB"/></g>`
    + `<g transform="translate(300 -40)"><circle cx="60" cy="60" r="62" fill="#EF4444" stroke="#FFFFFF" stroke-width="8"/>`
    + `<text x="60" y="88" text-anchor="middle" font-family="${FONT}" font-size="84" font-weight="800" fill="#FFFFFF">?</text></g>`;
}

// A bank card with a warning sign: "giving the AI your card".
function card() {
  return `<g filter="url(#psh)" transform="rotate(-10 200 160)"><defs><linearGradient id="cardg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1E3A8A"/><stop offset="1" stop-color="#0EA5E9"/></linearGradient></defs>`
    + `<rect x="0" y="40" width="400" height="252" rx="26" fill="url(#cardg)" stroke="#FFFFFF" stroke-width="5"/>`
    + `<rect x="40" y="110" width="64" height="48" rx="9" fill="#FCD34D"/><line x1="40" y1="134" x2="104" y2="134" stroke="#B45309" stroke-width="3"/>`
    + `<text x="40" y="222" font-family="${FONT}" font-size="34" font-weight="700" fill="#FFFFFF" letter-spacing="4">•••• •••• 4242</text>`
    + `<text x="360" y="92" text-anchor="end" font-family="${FONT}" font-size="34" font-weight="800" fill="#FFFFFF">AI</text></g>`
    + `<g transform="translate(270 190)"><path d="M70 0 L140 124 L0 124 Z" fill="#FBBF24" stroke="#111" stroke-width="8" stroke-linejoin="round"/>`
    + `<text x="70" y="108" text-anchor="middle" font-family="${FONT}" font-size="86" font-weight="800" fill="#111">!</text></g>`;
}

// A research page with a red FAKE stamp: "the AI made up the source".
function paper() {
  const lines = Array.from({ length: 7 }, (_, i) => `<rect x="36" y="${120 + i * 34}" width="${i % 3 === 2 ? 170 : 248}" height="14" rx="7" fill="#CBD5E1"/>`).join('');
  return `<g filter="url(#psh)" transform="rotate(6 160 200)"><rect x="0" y="0" width="320" height="400" rx="16" fill="#FFFFFF"/>`
    + `<rect x="36" y="44" width="200" height="26" rx="8" fill="#334155"/><rect x="36" y="80" width="140" height="14" rx="7" fill="#94A3B8"/>${lines}</g>`
    + `<g transform="rotate(-18 200 220)"><rect x="40" y="170" width="330" height="116" rx="16" fill="none" stroke="#DC2626" stroke-width="12"/>`
    + `<text x="205" y="262" text-anchor="middle" font-family="${FONT}" font-size="92" font-weight="800" fill="#DC2626" letter-spacing="6">FAKE</text></g>`;
}

const PROPS = { chat, card, paper };
export const PROP_NAMES = Object.freeze(Object.keys(PROPS));

/** The prop drawn into a box of `size` px at (x, y); '' for none. */
export function propSvg(name, { x, y, size = 400 }) {
  if (!name) return '';
  const draw = PROPS[name];
  if (!draw) throw new Error(`Unknown prop "${esc(name)}" (use ${PROP_NAMES.join(', ')})`);
  return `<defs>${SHADOW}</defs><g transform="translate(${Math.round(x)} ${Math.round(y)}) scale(${(size / 400).toFixed(4)})">${draw()}</g>`;
}
