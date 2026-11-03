# Vendored 3D files (offline, pinned)

Used only by the HTML move engine (`src/moves/engine-html.js`) inside the app's own headless browser.
No `npm install`, no CDN, no entry in `package.json`. The page is served from an allow-list of these files
(`src/moves/html/assets.js`); every other request is refused.

## three.js r186 (MIT, see `three/LICENSE`)

- Package: `three@0.186.0`, tarball integrity (npm registry, checked by Claude on 1 Nov 2026 in
  `AI-PopUp-work/reels/_kit3d/vendor-r186/SOURCE.txt`):
  `sha512-cr/fIM2ddMSVbYVgkfD4jLJv7Fh/8ZTjvo+7gQeSVGUZHxpx9FDwoL5iC7hUz/LiRA8wMbqfnb90xKfm1/HHkQ==`
- Copied (not edited) on 3 Nov 2026 from `AI-PopUp-work/reels/_kit3d/vendor-r186/three/`.
- `three.module.js` imports `./three.core.js`, so both files are needed. Size: 662,772 + 1,458,113 = 2,120,885 bytes
  (2.02 MiB, about 419 KB gzipped). That is 6 % over the 2 MB target. The npm package also ships minified builds
  (`three.module.min.js`, `three.core.min.js`); their size was not measured because taking them needs a network
  download, which waits for the owner's OK (phase 2).

| File | SHA256 |
|---|---|
| `three/three.module.js` | `9052042d676cb0fdc1ddfefe193053f34b7ac0513a616fdac4535d49987812ea` |
| `three/three.core.js` | `9edde002b066a9a05676a6127f67735b62baf399bdea529f2f7e31657da769e6` |
| `three/addons/environments/RoomEnvironment.js` | `55f466192cc84298755a424c5e040345006b2ee1455589b3b54126c2ea4123f4` |
| `three/addons/geometries/RoundedBoxGeometry.js` | `c5feab96123858ed8823c889b238dc8734adab7e760e3cfd21e7f3f2f3e348e3` |
| `three/addons/geometries/TextGeometry.js` | `edf69c1cd6087c84d020156d1adbb29b40b098e4cbe8da4c0c36bbadc58dceac` |
| `three/addons/loaders/FontLoader.js` | `a8d78ab85e596ef6c274023ee165520000f010011553dbfafe5c966387aca3d8` |
| `three/LICENSE` | `8b378ebe60e2fe500158cb0ac71cb5e8b7d92953c2abcc63a0eb90499653b5bc` |

The addons keep the npm folder layout (`examples/jsm/...` becomes `addons/...`) so their relative imports work.
The page's import map is `{"three": "/vendor/three/three.module.js", "three/addons/": "/vendor/three/addons/"}`.
A test (`test/moves-engine-html.test.js`) re-hashes every file above and fails if one changes.

## Font

`fonts/helvetiker_bold.typeface.json` is MgOpen Moderna from the three.js examples (MAGENTA Ltd, free to use and
redistribute with the licence in `fonts/LICENSE`; Latin letters, digits and basic signs only; no rupee sign).
SHA256 `bd68159ee0b8d10fe24b9daa2e32f19686f9d8269a79dc8d44203a66298bfa2f`.
The Node side reads it and hands it to the page as data (the page never fetches it).

## To update

1. Get the new tarball (needs the owner's OK for the download), check its npm integrity.
2. Copy the same files, update this table, and bump `STAGE_VERSION` (and `THREE_REVISION`) in
   `src/moves/html/assets.js` (cached frames are keyed on them, so every 3D move re-renders once).
   The stage fingerprint (part of every 3D cache hash) also hashes the bytes of every file in this folder that the
   page can load, the module pair and the font included, so swapping a file changes the hash even if the version
   bump is forgotten. The bump stays the way to force a redraw when the pictures change without a file changing.
3. Run `test/moves-engine-html.test.js` and `scripts/acceptance/html3d-spike.mjs`.
