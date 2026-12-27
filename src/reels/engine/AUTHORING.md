# AUTHORING: what a good scene looks like (engine v1.2-p0)

Written from the first full reel (81 s, 33 beats) and what its jury found. Every rule below is either measured by the gate (`BAR.md`), caught before
rendering by `lint-spec.mjs` (rule id in brackets), or both. Start from `templates/scene.js`: it already follows all of this.

## 1. The shape of one beat
1. **Arrive before the word.** The hero settles 0.15-0.25 s BEFORE the first headline word is spoken, never later than 0.35 s into the beat (`settle`, `easeInOut`).
2. **One primary mover.** One thing the viewer reads moves (a counter rolls, bars grow, a camera pushes on a lit prop, a stamp slams). Everything else is quiet.
3. **Hold, then settle.** After the entrance the picture rests; secondary motion is slow (drift, parallax, a cursor). A beat > 2 s always has a slow mover so no 2 s window falls under 3/255 [gate: motion-low2s].
4. **A visible change at least every 1.5 s**, listed in `events` (absolute seconds). Beats are 2.0-3.5 s; never > 3.2 s without a sub-event [GAPSPAN].

## 2. The words and the screen say the same thing
- **The payoff word is in the headline.** If the voice says a number or a unit (42, "guna", "gigawatt"), the headline of that beat carries it, or the beat declares `spokenOnly: ["42"]` [PAYOFF].
- **A named source is spoken, so it is on screen.** List names in `spec.namedSources` ("IT Ministry"): any beat that says one without it in the headline is flagged [NAMEDSRC].
- **A number appears when it is said, not before.** A chip with a number gets `at` = the time the number is spoken (the engine hides it until then and pops it in over 0.18 s). Chips that showed "42 MW" 2.4 s early gave the payoff away [CHIPSPOIL].
- **The headline is not stale.** If the voice moves on, the headline moves on (split the beat). A headline whose last word was said > 1.8 s before the voice stops is flagged [STALEHEAD].
- **The pose matches.** `count_N` only when the beat says or shows N (else declare `count`) [POSECOUNT]. Pick open / pointing poses for growth, not a stop palm.
- **Every number on screen is in `research/sources.md`** or `derived`; Roll-ups: a counter ramp longer than 0.6 s shows unsourced intermediate numbers [RAMP].

## 3. Smoothness
- **Never a global dim, flash or grey dip.** It moves every pixel (so it games a pixel-spike metric) but not the picture; the gate does not count it (`BAR.md`) and `review.mjs` flags it as FLASH. Use `softPunch(t, t0)` on ONE prop: a bounded pop (scale <= 1.06, nudge <= 12 px, warm rim <= 0.45).
- **Light/dark changes are crossfades.** A paper <-> dark change on a cut flips the whole frame's luma in one frame (0.8 -> 0.1) [THEMEFLIP]. Use `in: {type: "crossfade", dur: 0.2}`; declare `hard: true` only for a deliberate slam. Never 4 flips inside 12 s [FLIPDENSITY].
- **Props do not flicker.** No marked prop reverses direction more than 1.7 times a second (the beam that flipped every 0.2 s read as frantic); a deliberate shake is declared `punch: ["prop-name"]` [PROPREV, probe].
- **The hero band (y 330-1200) is never empty at a beat start**: >= 35 % covered 0.1 s and 0.3 s in [HEROEMPTY, probe]. Something must have arrived before the cut.
- **Follow the voice.** `followVoice(headline.words, 'terah')` returns an eased 0..1 that reaches 1 exactly when that word is said: tie a bar, a needle or a count to it instead of a fixed duration.
- **Pose changes are a single-frame swap** (the engine default; `presenter.fade` > 0 brings a dissolve back but it double-exposes two torsos for 1-2 frames).
- **Opt-in extras (v1.3b; nothing changes unless the spec sets them):** `presenter.props: true` draws `presenter.propEvents` (`[[t, kind]]`, kinds `bulb|question|check|cross|spark|arrow|clock|heart`; `pose-plan.mjs --props` writes them) as small SVG reaction props above-left of the head, one at a time, 0.95 s each. `presenter.idle` (0-1) scales the breathing and sway (leave it out for the normal motion; it never goes above 1). `motion.chipPop: "spring"` pops `at` chips in on the Stage spring (100 % at 150 ms, +7 % at 260 ms, settled by 500 ms) instead of the linear 0.18 s pop. `lint-spec` refuses other values [V13].

## 4. The kit (page/util.js, pure in t)
`easeInOut(x)` slow-in slow-out, `settle(t, t0, dur)` arrive and stay, `springDamped(t, k, c)` one soft overshoot, `dampedSine(t, t0, amp, freq, decay)` a settle wobble,
`followVoice(words, key)`, `softPunch(t, t0, opts)`, `popIn(u)` the Stage spring pop (v1.3b); plus `pop`, `lerp`, `smooth`, `outCubic`, `outBack`, `clamp`. Props: `engine/props.js` (windowCard, label, stamp, chip, cursor, factChip, ...), 3D: `engine/kit3d.js`, `engine/digits.js`, `engine/bars.js`.

## 5. Hard rules (tests fail otherwise)
Pure in `t` (no `Date`, `Math.random`, `performance.now`, timers, CSS animation: `test/purity.test.mjs`); text >= 22 px; `mark(el, name, kind)` every box the gate should see; style props with `transform` (the motion floor owns `translate` / `rotate`); no project words in the engine folder.

## 6. Waivers
A rule is a warning by default and an error with `lint: {strict: true}` in the spec (new reels are scaffolded strict) or `--strict`. A beat can waive a rule it has a reason for: `lintOk: ["HEROEMPTY"]`. Say why in a comment next to it.

## 7. The loop
`node lint-spec.mjs spec.json --strict --probe` (seconds + a minute for the probe) -> `node make.mjs spec.json --reel-id <id> --preview` (only changed windows render, about 10 frames/s) -> `node review.mjs <preview mp4> spec.json --out dir` (flags, strips, 1:1 crops) -> fix -> repeat; the full-size render happens once, at the end (`make.mjs` without `--preview`, same `--reel-id`).

## 8. Running the engine from an agent: the RESULT line, exit codes and retries
Sections 1-7 are unchanged since v1.1 (the pictures did not change). From v1.2-p0 every tool of the loop (`make`, `render`, `lint-spec`, `assemble`, `gpu-test`, `doctor`, `lock-status --json`) ends its stdout with one line `RESULT {json}`. The full contract is in `README.md` ("The RESULT line"); what an agent needs:
1. **Parse the LAST stdout line that starts with `RESULT `** (everything after those 7 characters is JSON). `make` also prints its children's RESULT lines in the middle of its output; do not stop at the first one. In Node: `const line = out.split(/\r?\n/).filter(l => l.startsWith('RESULT ')).pop(); const r = JSON.parse(line.slice(7));` (`lib/result.mjs` has `parseResult(text)`).
2. **No RESULT line at all means the process was killed** (power loss, `taskkill /F`). Run `node lock-status.mjs`, then run the same command again; finished windows are kept.
3. **Decide on `ok`, then `code`, then `retryable`.** The exit code alone is ambiguous (render exit 1 stands for eight different codes). `message` is for a human; `outputs` lists finished files with size and sha256; `windows` says how many windows were cached or rendered.
4. **Act on the code:**

| `code` | exit (make / render / lint-spec) | retryable | what it means and what to do |
|---|---|---|---|
| `lint_failed` | 10 / 4 / 1 | no | The beats break the bar. The lint messages are printed above the RESULT line; `lint` has the counts. Edit the spec or the scenes. |
| `spec_invalid` | 2 / 1 / 2 | no | The spec could not be used at all, so the lint never ran: file missing, broken JSON (spec or timeline), a wrong type (`"beats":"oops"`, `scenes` as a list), or a bad `--reel-id`. Fix the file. This is NOT `lint_failed`. |
| `spec_path_outside` | 2 / 1 / 2 | no | A path in the spec is refused (absolute, `..`, drive letter, `:`, reserved name, a junction that leaves the folder). `issues` names each field. Fix the spec; do not add `--allow-outside-paths` unless the owner said so. |
| `usage` | 2 / 1 / 2 | no | A bad flag or number, or a bad settings file. Fix the command. |
| `page_error` | 20 / 1 / - | no | Your scene or the engine page threw; `message` carries the page's own text. Fix the scene. |
| `page_network_blocked` | 20 / 1 / - | no | A scene tried to reach a network address; `urls` lists them. Remove the request. |
| `gate_failed` / `gate_carried` | 21 / 5 / - | no | A window failed its pixel gate (`failures` has check and time), or a window accepted earlier with `--gate warn` is carried into a `--gate on` run. Fix the scene; finished windows stay cached, only the failed window re-renders. |
| `tool_missing`, `browser_launch_failed`, `render_failed`, `internal` | 20 or 1 | no | Not a spec problem. Run `node doctor.mjs`, then report `message` to the owner. |
| `disk_low` | 3 | **yes** | Under 600 MB free on the system drive or the scratch drive. Free space, then run the same command. |
| `engine_busy` | 75 | **yes** | Another render holds the render lock (or the effects lock) and the wait ran out (`--lock-wait <min>`, default 40). `holder` and `position` say who. Wait a few minutes and run the same command. |
| `file_locked` | 20 / 1 | **yes** | A virus scanner or indexer held a file for ~9.5 s. Wait about 10 s and run the same command. |
| `interrupted` | 130 | no | Ctrl+C or SIGTERM. Run it again. |

A sensible loop: run `make`; `ok` -> done; `retryable` -> wait (`engine_busy` 1-5 min, `file_locked` 10 s, `disk_low` until space is freed) and run the SAME command, giving up after about five tries (guidance, not engine behaviour); anything else -> fix the cause in the table, run again. A re-run renders only what changed, so retrying is cheap.

## 9. What a spec may contain
- **Paths are relative and stay inside the spec folder.** No drive letter, no `\\server\share`, no leading `/` or `\`, no `:`, no `..` that leaves the folder, no Windows device names (CON, NUL, COM1 ...), no junction or link that points out. `timeline`, `sources`, `audio.*`, `mouth.*`, every `scenes` and `assets` value are checked. A scene `import` or an asset named in scene code stays inside the reel folder (or comes from `engine/*` and `three`). `scenes`, `assets`, `audio` and `mouth` are JSON objects, never lists.
- **No machine paths in a spec.** An absolute `scratch` is an error: scratch is a machine setting (`--scratch`, `REEL_SCRATCH`, or the settings file). Leave `scratch` out.
- **Beat ids** match `^[A-Za-z0-9_-]{1,64}$` (lint error `SPEC`): the review step turns them into file names.
- **Scenes must not touch the network.** No `fetch`, XHR, WebSocket, image, font or iframe URL that points at an address; everything comes from the reel folder, `engine/*`, `three` and the bundled fonts. A blocked request fails the render with `page_network_blocked` and the URLs. `window.open`, navigation, `<meta refresh>`, `<link rel=preconnect>` and WebRTC to local ports are blocked as well (a popup or a navigation also ends `page_network_blocked`): treat any attempt to leave the page as a bug.
- **Always pass `--reel-id <id>`** to `make`, `render` and `assemble` (one id per spec file, also for chapter working copies). Without it the cache folder name depends on the folder path, and a moved or copied reel starts with an empty cache.
- **Touching files no longer re-renders.** Window keys come from file CONTENT, not name, size or time: a re-save without change, a copy of the folder or a restored backup keeps its windows. A real edit of a scene, of a helper it imports, of an asset it names, or of a shared engine input (page code, rig, poses, a Chrome or puppeteer-core update) re-renders the windows it touches.
- **`--allow-outside-paths`** turns the path errors into warnings. Use it only with the owner's word. The reference reel needs it until its spec is migrated (`mouth.schedule` = `../_kit3d/runner/out/mouth.json` and an absolute `scratch`).

## Shot specs (one-beat 3D b-roll)
A spec with exactly one beat (no headline, pose, poseEvents or chips), no chapters / counter / tracker / timeline / audio is linted with the shot rules (profile: shot), not the reel rules, and its scene file must then be the hero3d, repair3d, compare3d, gauge3d or model3d template (SHOT-SCENE otherwise). Size 1080x1920, 30 fps, 1 to 15 s; `params.hero` is 1-8 letters. To judge such a spec as a reel anyway, set `lint.profile` to `v1` or `v2`. The numbers: BAR.md "Shot profile". A repair3d seat time (`params.seatT`, or the first event) must be a whole frame at 30 fps, a multiple of 1/30 s such as 2.1 s, or the lint stops it with SHOT-SEAT: the scene draws the contact on the next frame and the sound is placed on the nearest one, so an off-grid time would let the sound lead the picture. A repair3d beat must also list a sound event at the contact time (SHOT-CONTACT: `events` holds `seatT`), and the contact must leave the frames the latch needs to close before the last frame (SHOT-SEAT names the latest seat); both rules apply to a repair3d beat in a normal reel too.

A **model3d** beat is a real object: one CC0 glTF model of `../assets/models-cc0` (licence line and hash per asset in its LICENCES.md) in studio light (HDRI, soft-shadow key, rim), a slow orbit fitted so the object fills about 84 % of the width or 62 % of the height, no text. `params.object` is a folder of that directory (SHOT-PARAMS otherwise), `params.bg` is `white` (default; a desk multiplies the clip over its paper) or `paper`. Do not choose the object by hand from a word: `node object-shot.mjs --line "<spoken line>" --out <dir>` picks it by meaning (`lib/object-pick.mjs`, English and Hinglish keywords, no keyword = no object, `exclude` keeps a reel from repeating one) and writes the shot; after rendering, `--record <dir> --file clip.mp4 [--still s.png] [--crop x,y,w,h]` writes `insert.json` (size, fps, blend, crop, object, why, model licence + hash) for the desk engine. The frame report of model3d carries `crop` (the pixel rectangle that holds the object on the whole orbit). The server serves the models at `/models/` from `MODELS_DIR` (`lib/paths.mjs`, setting `models`; the app copy of the runner must set it). Not in the window cache key: a changed model file needs the cache cleared.

**A see-through object for a desk** (no rectangle, no floor): `node object-cutout.mjs --line "<spoken line>" --out <dir> [--dur 4] [--event t]`. One command: f0001.webp.. with alpha (15 a second, at most 60, so at most 4 s; at most 820 px a side), `still.png` and `insert.json` version 2 (frames, size, `deskW` = how wide it lies on the desk, from the table in `lib/object-cutout.mjs`, events, model licence + hash). It prints the seconds a picture, the folder's size and the memory the pictures take on the desk. The view is `params.bg: "none"`: seen from above (higher for a flat thing), light from the upper left, a small turn. Stage lays it down with `node render/insert-frames.mjs <reel> <dir> <name> [--at s]`. `object-shot.mjs` (clips) refuses `--bg none`.

A **compare3d** (A vs B, true-ratio bars under the page crop) or **gauge3d** (signed value) beat shows numbers, so it is refused (SHOT-OBJECT) unless each number has a `value`, the exact source `text` it stands in (with its sign: "-18" is not "18") and the object has `unit`, `source` (the line on screen) and `sourceId`. compare3d also needs `shot` (a key of `assets`: the crop of the page) and `marks.a` / `marks.b`; gauge3d a `range` that holds zero and the values. compare3d refuses values more than 75 : 1 apart (its smaller bar would be under 4 px and could not be drawn at its true height); the gauge needle never goes past the value. The values appear at `params.stopT`: a whole frame, at least 1.1 s after the beat start and 1 s before the end, with the same time in `events` (SHOT-STOP). The same rules hold in a normal reel. All fields: the head of each template.
