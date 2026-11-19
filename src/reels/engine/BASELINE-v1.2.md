# BASELINE v1.2 (P0.2): measured on EXISTING renders only, 18 Nov 2026

No new render was made. All numbers come from finished mp4 files, read-only. The raw tool text output (and the pace-check qc-v2.json / reel-meta.json of the Bijli final) is kept in `AI-PopUp-review/R3-V13A-EVIDENCE-nov18/`; the scratch folder was deleted.

## Boxes used (fixed for v1 AND v2: section 9.3 #7 of the plan)
- R3 face box (head only): `--face 690,1320,260,280`
- R3 stage box (hero band): `--stage 0,330,1080,870`
- The plan's section 1 used `--stage 0,330,1080,900` for its 67.6 % row. Both were run: the face number is the same; stage active differs by 0.2 points (88.6 % vs 88.4 %), events 351 vs 348.
- Judge the face gate on the final render (the tool reacts to compression).

## Which renders
| Render | What it is | sha256 (first 16) |
|---|---|---|
| Bijli `rnd_0mw2gow6kcaa1ffdf4c/final.mp4` | R3 runner v1.1, 81.3 s | aa4d7a27b6da67c5 |
| GPT-6-Cyber `rnd_0mwaw5vq265413a8680/final.mp4` | hand-built 3D + his camera take, 97.9 s (NOT R3; comparison only) | a6237234aa8cf912 |
| MacBook `rnd_0mvyx6cfg5517d629ee/final.mp4` | hand-built 3D, 88.9 s (NOT R3; comparison only) | b95efcdec6705b3f |

**Difference from the brief:** the app media folder holds only ONE distinct R3 render. Bijli has two render rows (`rnd_0mw2gn2bxce962ec52e` and `rnd_0mw2gow6kcaa1ffdf4c`) with the same sha256. `app.db` (read-only) has zero `engine.reels` jobs: the in-app engine has never rendered a reel. Every other render in the app is an import from HyperFrames, Stage or a camera edit. So "2 more R3 renders" do not exist; the two hand-built 3D reels of plan section 1 are measured instead, to check the plan's numbers.

## 1. Pace (tools/qc/stage-pace.py; bars gap <= 0.6 s, dead <= 10 %, active >= 70 %, face >= 80 %)
| Reel | Boxes | Gap | Dead | Active | Face | Plan section 1 | Match |
|---|---|---|---|---|---|---|---|
| Bijli | R3 (stage h 870) | **1.10 s FAIL** @15.87-16.97 | 5.2 % | 88.6 % | **67.6 % FAIL** | 1.10 / 5.2 / 88.4 / 67.6 (h 900) | yes (active +0.2 from the box height) |
| Bijli | R3 (stage h 900) | 1.10 s FAIL | 5.2 % | 88.4 % | 67.6 % FAIL | same | exact |
| GPT-6-Cyber | default | **1.87 s FAIL** @35.43-37.30 | **15.3 % FAIL** | 71.7 % | 81.7 % | 1.87 / 15.3 / 71.7 / 81.7 | exact |
| MacBook | default | 3.53 s FAIL | 52.9 % FAIL | 7.3 % FAIL | 60.3 % FAIL | 3.53 / 52.9 / - / - | exact |

Bijli info: stage gap p90 0.37 s, gaps over 1 s 0.3 % (prints as 0 %), 351 stage events.

## 2. Hook and loop (pinned snapshot of `_stage/qc/hook.py` and `loop.py`, `vendor-stage/SNAPSHOT.txt` has the sha256)
| Reel | Ink frame 0 (>= 2 %) | Motion from (<= 0.3 s) | Emptiest 0-3 s (>= 1 %) | Loop seam band (<= 3.0) | Seam full frame |
|---|---|---|---|---|---|
| Bijli | 26.1 % | 0.033 s | 23.5 % @1.10 s | **144.86 FAIL** | 155.61 |
| GPT-6-Cyber | 4.5 % | 0.033 s | **0.0 % FAIL** @1.667 s | 27.79 FAIL | 51.18 |
| MacBook | 4.7 % | 0.033 s | 2.0 % @0.367 s | 17.45 FAIL | 18.28 |

All equal plan section 1.3 (144.9 / 27.8 / 17.5 after rounding). `hook.py` measures ink against the paper colour: on a dark 3D beat its numbers are not meaningful (plan G14); `pace-check.mjs` adds a luma-spread measure for dark frames.

## 3. muse-eval (tools/qc/muse-eval.py, chapter start 0)
| Reel | LUFS / TP | Motion mean | Lowest 2 s | Longest near-static | Cuts | Cut gap max |
|---|---|---|---|---|---|---|
| Bijli | -14.0 / -3.3 dBFS | 8.76 | 3.66 | 0.0 s | 71 | 3.2 s |
| GPT-6-Cyber | -14.5 / -1.1 dBFS | 9.18 | 1.26 | 0.8 s | 59 | - |
| MacBook | -14.0 / -2.6 dBFS | 0.66 (FAIL) | 0.19 | 4.6 s | 4 | 22.3 s |

Note: muse-eval's "voice match" compares against the hard-coded Bijli `vo.wav`: 0.992 for Bijli, meaningless (0.07 / 0.03) for the other two.

## 4. Continuity (tools/qc/continuity.py v4)
| Reel | Shots / transitions | Anchor blanks | Cadence | Stillness | Fast+sharp |
|---|---|---|---|---|---|
| Bijli | 21 / 27 | 0 | CV 0.49, mean 2.05 s | 13 % | 63 frames |
| GPT-6-Cyber | - | 0 | CV 1.05, mean 1.87 s | 21 % | 39 frames |
| MacBook | 1 / 0 | 0 | - | - | the tool CRASHED while printing (`Unknown format code 'f' for object of type 'str'`, 0 transitions); a tool bug, not a reel result |

## 5. Mouth (reels/ai-bijli/mouth.json)
2469 frames, 117 runs: the shape changes on **4.70 %** of frames (plan: 4.7 %). Frames: closed 225, small 1963 (79.5 %), wide 46, oo 235. Legacy file (no voSha). Gate: ok, min hold 0.133 s, max 5 changes/s, pauses 100 % closed.

## 6. doctor.mjs (read-only, with the brief's REEL_* env)
`doctor: everything the runner needs is there`, RESULT ok (0.4 s). puppeteer-core 25.16.0, Python 3.12.13, Rhubarb 1.14.0, chrome version "unknown (pin highest found)". It created the small state folder `C:\tmp\reel-engine-state\runner-next-3d735f` (the runner's per-copy state, as for every runner copy).

## 7. The existing test suite of the copy, before any change
`node run-tests.mjs --no-browser`: 402 tests, 399 pass, 2 fail, 1 skipped. Both failures exist in `_kit3d/runner` too (the copy is byte-identical) and are environment facts, not code bugs:
- `doctor.mjs prints ... puppeteer-core` - the test clears the REEL_* env, and without a settings file this machine has no default Chrome / puppeteer path.
- `the Bijli spec reports exactly 2 issues (scratch, mouth.schedule)` - the Bijli spec was migrated on 12 Nov (`mouth.schedule` is now relative), so only `scratch` is reported.
