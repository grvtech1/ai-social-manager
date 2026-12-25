# CHANGELOG v1.3b: the page-side batch (19 Nov 2026, runner-next only)

Builds on v1.3a (node-side gates and authoring tools, already in runner-next). Nothing here is in `_kit3d/runner` or in the app. Porting is a later, separate step that needs the user's explicit "deploy karo".
Plan: `AI-PopUp-review/PLAN-r3-3d-engine-upgrade-nov18.md` (P2.2 spring pop, P2.3 reaction props, P2.4 60 fps, section 4.1 window-key rule, section 9 lead review). Evidence: `AI-PopUp-review/R3-V13B-EVIDENCE-nov19/`.
v1.4 (push / throw / carry transitions) is NOT in this batch: it stays conditional on the proof reel (lead review 9.2 #3).

## What changed (every option OFF unless the spec sets it)
| Item | Spec key | Files | Default output |
|---|---|---|---|
| (a) Reaction props: small SVG shapes (no text), above-left of the head (box x 580-700, y 1204-1324), one at a time, 0.95 s each, pop in on `popIn`, fade out over 0.18 s | `presenter.props: true` + `presenter.propEvents: [[t, kind]]` (kinds `bulb question check cross spark arrow clock heart`; `pose-plan.mjs --props` writes the events) | new `page/reactprops.js`; `page/engine.js` (mount + render); `lib/spec.mjs` (`props` in the page spec) | not mounted |
| (a) Idle scale: breathing and sway of the rig multiplied by 0..1 (never above the shipped motion, plan section 6) | `presenter.idle` (number 0-1) | `lib/rigpatch.mjs` (two more patched lines of the served rig; the shared rig file is not edited); `page/engine.js` sets `window.__idle` only when the spec has it; `lib/spec.mjs` | unset = factor 1; `x * 1` is exact, so the bytes are the same |
| (a) Window key | - | `lib/segkey.mjs`: `props` and `idle` in the shared key object | both undefined when unused, `JSON.stringify` drops them: the key string of an old spec is unchanged (apart from the page digest, below) |
| (b) 60 fps: the mouth slice in the window key spans 1 s of frames (`fps`), not a fixed 30 | - | `lib/segkey.mjs` | at 30 fps `fps` = 30: same key |
| (b) 60 fps: a mouth schedule made at another fps than the spec | - | `lib/mouthfile.mjs` (`fpsReason`) | an engine-made schedule (voSha) or the new-reel placeholder is rebuilt; a legacy schedule (may be shared) or one without a voice is refused with the fix. Same fps = nothing changes |
| (c) Spring chip pop for `at` chips (100 % at 150 ms, +7 % at 260 ms, settled at 500 ms; opacity over 0.1 s) | `motion.chipPop: "spring"` (default `"linear"` = the 0.18 s pop) | `page/util.js` (`popIn`, `POP_IN`, ported from `_stage/core/ease.js`, parity test); `page/engine.js` (chip branch; `chipPop` is excluded from the floor on/off test) | linear pop, same code path |
| (d) `cam()` exported from `page/motion.js`; `templates/loopend.js` imports it instead of a copy of the formula | - | `page/motion.js`, `templates/loopend.js`, `test/templates-v13.test.mjs` | same numbers (proved below by rendering the template reel before/after) |
| (e) Voice-driven mouth rate cap 8 -> 10 changes/s (coordinator decision) | (`presenter.mouthSource: "voice"`, v1.3a) | `bar-v2.mjs` (`mouthVoice.maxChangesPerS: 10`), `lib/mouthvoice.mjs` (`VOICE_POLICY` `voice-v2`), `lib/mouthfile.mjs` (a `voice-v1` schedule is rebuilt) | Rhubarb mouth (default) untouched |
| Sanitiser | `presenter.props` boolean, `presenter.idle` number 0-1, `motion.chipPop` `linear|spring` | `lib/sanitize-v13.mjs`, `bar-v2.mjs` (`CHIP_POPS`, `IDLE_MAX`) | lint output of a spec without these keys is unchanged |

Measured voice-mouth numbers (cap 8 -> 10): on the approved 81 s reel's voice the shape changes on 18.6 % of frames at 8/s and 21.7 % at 10/s (open 83.1 %, gate OK); the ceiling is 10/30 = 33 %. Rhubarb on the same reel: 4.7 %. The test pin stays >= 15 %.

## How to enable (spec)
```jsonc
"presenter": { "props": true, "propEvents": [[1.6, "bulb"], [3.1, "check"]], "idle": 0.5 },
"motion": { "drift": 1, "parallax": 1, "float": 1, "glint": 1, "bloom": 1, "grain": 1, "chipPop": "spring" },
"fps": 60   // the mouth schedule is rebuilt at 60 fps when it is engine-made; a legacy one is refused with the fix
```

## Cache and bar
- `barHash()` is unchanged: `9fda802da3` (it hashes only `BAR`; no bar number moved). `test/barv2.test.mjs` is not edited.
- **Every window key changes once**: page files changed (`sharedInputs().page`) and so did `lib/rigpatch.mjs` (`sharedInputs().rig`). Every cached window renders once more on the first run after a swap, exactly as in v1.2-p0. After that, an unset option leaves the key alone; a set one changes only the keys of the reel that sets it.
- The plan's rule holds: one page batch, one cache invalidation.

## Byte regression (SwiftShader, options OFF)
Reference = the UNCHANGED `_kit3d/runner` (v1.2-p0), rendered twice; then `runner-next` once with every new option off. Renderer in every run: chrome-headless-shell 153.0.8010.12 (`HeadlessChrome/153.0.8010.12`), WebGL renderer string `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) ...), SwiftShader driver)` (recorded in each manifest). Spec: the approved 81 s reel's own `reel.spec.json` (not copied, read in place) and a copy of the demo fixture with one `at` chip.
| Check | Frames | Reference pass 1 vs pass 2 | runner-next vs reference |
|---|---|---|---|
| render.mjs window w00 (0-8 s), mp4 sha256 (the plan's P2.8 method) | 240 | identical, `9733a658230f18d7...` (= the v1.2-p0 gate's own w00, `R3-P0-GATE-AFTER2`) | **identical** (manifest sha = file sha) |
| render.mjs window w02 (16-24 s), mp4 sha256 | 240 | one reference run: `00ad911b5263b1dd...` = the v1.2-p0 gate's w02 | **identical** |
| PNG sha256 of every screenshot, frames 0-239 + 780-899 (hook, 3 beats, pose events, mouth, a wipe, a dark beat, chips, tracker) | 360 | 357 identical, **3 differ (221, 222, 230)** | 360 equal a reference variant (357 identical; 221/222/230 equal pass 1) |
| PNG sha256, demo copy with an `at` chip (linear pop path) + a crossfade, frames 45-90 + 222-232 | 57 | identical | **identical** |
| Template reel (hero3d / cursordemo / savecard / loopend) built with the OLD loopend (mirrored formula) on `runner` vs the NEW loopend (`cam()` import) on `runner-next`, frames 0-5 + 330-359 (the loop seam) | 36 | - | **identical** |
| `presenter.idle: 1` vs no idle key (PNG) | 2 | - | identical (`idle: 0` differs only inside the presenter box x 612-1079, y 1315-1919) |

Finding about the reference itself (pre-existing, not caused by v1.3b): at the PNG level, a screenshot depends a little on what the session drew before it. A fresh session that starts at frame 216 gives different bytes for frames 216-239 than a session that seeks from frame 0 (frame 239: 3448 pixels, max 97/255, all inside the headline glyph edges, x 154-840 y 136-186; invisible, see the evidence crop), and three frames (221, 222, 230) differ between two identical sequential runs. The encoded windows (always rendered from their first frame) are byte-identical across runs and match the v1.2-p0 gate, so the plan's contract holds; PNG-level comparisons must use the same seek sequence and allow those three frames.
Second finding: with `REEL_CHROME` pointing at desktop Chrome 157, `--gpu swiftshader` actually rendered on the Intel GPU (renderer string `ANGLE (Intel ... Direct3D11 ...)`) while the RESULT line still said `used: swiftshader, verified: true`; 5 of 417 PNG frames differed between two such runs. The byte-regression above therefore uses chrome-headless-shell (`REEL_CHROME` set for these runs only; no setting was changed).

## Tests
- `node run-tests.mjs --no-browser`: 519 tests, 515 pass, 3 fail, 1 skipped. The 3 failures are environment facts and fail the same way in the unchanged `runner`: `doctor.mjs prints ...` and `the ... spec reports exactly 2 issues` (the known 2, see `BASELINE-v1.2.md` section 7), and `the minutes estimate falls back to defaults ...` (`test/assemble.test.mjs`: it reads the shared speed file `C:/tmp/reel-engine-speed.json`, which the proof renders updated with a fast demo speed; it passes with `REEL_SPEED_FILE` pointing at an empty file).
- Browser tests, one file at a time (page changed): chipat 1/1, gate 1/1, gpucheck 1/1, netblock 10/10, probe 1/1, browser.test 4/4.
- New / changed tests: `test/keys-v13b.test.mjs` (6: unset options leave page spec, content hash and keys alone; set ones change the keys; mouth slice 1 s at 60 fps and unchanged at 30 fps; fps-mismatch rebuild / refusal; voice-v1 rebuild; sanitiser), `test/reactprops.test.mjs` (6: kinds = PROP_KINDS, no text, one at a time, pure state, box outside the hero band / IG zones, `popIn` points + parity with `_stage/core/ease.js`), `test/rigpatch.test.mjs` (+1: idle unset is bit-for-bit the unpatched breathing and sway), `test/templates-v13.test.mjs` (loopend imports `cam`), `test/mouthvoice.test.mjs` (cap 10, pin still >= 15 %). Written first and seen failing (7 red) before the code.
- `barHash()` = `9fda802da3`, unchanged; the pinned test is untouched.

## Port note (later, user-approved step; not done)
Files that differ from `_kit3d/runner` (the pinned engine the app vendors byte-for-byte):
- Changed by v1.3b (21): `page/engine.js`, `page/motion.js`, `page/util.js`, new `page/reactprops.js`; `lib/rigpatch.mjs`, `lib/segkey.mjs`, `lib/spec.mjs`, `lib/mouthfile.mjs`, `lib/mouthvoice.mjs`, `lib/sanitize-v13.mjs`, `lib/server.mjs` (warning text only), `bar-v2.mjs`, `templates/loopend.js`; tests `test/keys-v13b.test.mjs` (new), `test/reactprops.test.mjs` (new), `test/rigpatch.test.mjs`, `test/templates-v13.test.mjs`, `test/mouthvoice.test.mjs`; docs `README.md`, `AUTHORING.md`, this file.
- Already different since v1.3a (unchanged here unless listed above): `lib/lint.mjs`, `lib/mouth.mjs`, `lib/result.mjs`, `lint-spec.mjs`, `make.mjs`, `mouth-schedule.mjs`, `test/words.test.mjs`; new in v1.3a: `bar-v2.mjs`, `mouth-voice.mjs`, `pace-check.mjs`, `pose-plan.mjs`, `sfx-cues.mjs`, `use-template.mjs`, `vendor-stage/`, `lib/{intents.json,lint-v2,meta,mouthvoice,poseplan,qcv2,sanitize-v13,sfxcues,templates}.mjs`, `templates/{cursordemo,hero3d,loopend,savecard}.js`, `BASELINE-v1.2.md` and the v1.3a tests.
- Pixel-path files for the app's drift test: everything under `page/` and `lib/rigpatch.mjs` (both are in `sharedInputs()`).

How to port when the user says "deploy karo": plan section 4.2 P3 (swap `runner` -> backup, `runner-next` -> `runner`; in the app worktree `node test/engine/sync-from-upstream.mjs`, update `VENDOR.md`, `npm run test:engine`, full app gate). The app schema needs no change: every new key sits under `presenter` or `motion` (plain objects in `src/reels/engine-spec.js`). After the swap every cached window renders once.
