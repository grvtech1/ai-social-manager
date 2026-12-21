# BAR - the numbers the engine enforces

Source: `references/_analysis/BAR-8-REFS-nov04.md` (8 reference reels, measured with `tools/qc/muse-eval.py`). The owner, 4 Nov: "the engine must be
better than the 3D references I gave, so that ONE pass gives a better result". So every number below is at or beyond the best reference, it is
checked by a script (not by eye), and a miss stops the work before time is spent: `lint-spec.mjs` before render, `gate-segment.mjs` after every
rendered segment, `sheet.mjs` before the full render. All values live in `bar.mjs`.

| Bar | 8 references (best / median) | Engine enforces | Where |
|---|---|---|---|
| Visible changes per minute | 43 / 34.5 | **>= 40**, no two changes closer than 0.4 s counted twice; a spike counts only when the CONTENT changed (motion / content-change <= 300: a global dim, flash or grey dip is ~1000 and never counts) | lint-spec (spec), gate-segment (pixels, rolling 16 s incl. the step across the window boundary; same detector and numpy median as muse-eval) |
| Longest span without a change | n/a (one reel froze 22 s) | **<= 3.2 s** between beat start, sub-event, pose change, tracker landing | lint-spec |
| Motion mean (10 fps, 90x160, /255) | 9.25 / 5.2 | **>= 6** per segment | gate-segment |
| Lowest 2 s window | 2.26 / 1.4 | **>= 3** | gate-segment |
| Longest still run (diff < 0.5) | 0.5 s / 5.4 s | **<= 1.0 s** | gate-segment |
| Presenter area never frozen | not measured | mean diff >= 0.15/255 in the bottom-right block over any 2 s | gate-segment |
| Light beats (paper) | 1 reel dark, 7 light + dark punctuation | **55-75 % of the time light** (about 2/3) | lint-spec |
| Background luma, light beat | about 0.9 | **0.82-0.95** (median of the margin bands) | gate-segment, sheet |
| Background luma, dark beat | n/a | **0.03-0.12** | gate-segment, sheet |
| Black / blank frame | none | none (luma mean < 0.02 or std < 0.012 fails) | gate-segment |
| Headline | 1 caption, 4-6 words, 1 accent word | **2-7 words, 1 key word, <= 2 lines, no one-word line**, words = a consecutive run of one caption unit with the spoken times | lint-spec, gate-segment (report) |
| Font sizes | n/a | headline words >= 64 px (key >= 80), every other text >= 22 px | gate-segment (report) |
| Safe zones | n/a | text/cards x 24-1056, y >= 40, text ends above y 1632 (platform UI), headline above y 330 | gate-segment (report) |
| Presenter poses | 8+ expressions | **>= 8 distinct poses** in a reel, every pose at the locked head scale (0.85-0.88) | lint-spec |
| Presenter bottom row | n/a | row y1919 holds >= 120 non-background px under the presenter, every frame | gate-segment |
| Mouth | n/a | 3 states + oo on a real Rhubarb F, every state >= 4 frames (0.133 s >= 0.12 s), <= 6 changes in any 1 s, pauses >= 0.15 s closed | mouth-schedule (gate), tests |
| Numbers on screen | n/a | every number (>= 2 digits or decimal) is in the sources file or listed in `spec.derived` | lint-spec (headline, chips, tracker, counter, scene string literals) |
| Chapter strip | live counter | strip label = chapter of the beat, chapters = `timeline.segs` times (+/- 0.02 s) | lint-spec |
| Loudness | -14.1 to -14.2 LUFS | **-14 +/- 1 LUFS, true peak <= -1.5 dBFS** (references reach -0.9) | mux |

## Beyond the references (built in, not asked of the scene author)

- **Motion floor on every beat** (`page/motion.js`): camera sway + 1.2 % push-in, depth-layer parallax (shadows far, cards mid, stamps and chips near),
  idle float on near props, a light glint sweeping the hero band every 1.7 s, a breathing bloom, film grain that changes 10 times a second, and a few
  degrees of orbit on every 3D insert. The spec can switch each part off (`motion: {glint: 0}`); a scene cannot forget it.
- **Lit 3D by default**: `kit3d.js` gives `lightRig` (key + rim + fill + hemisphere), `contactShadow`, `bobY`, PMREM room lighting and tone mapping in
  `createInsert`, so a new 3D insert is lit and shadowed without extra work.
- **Presenter always alive**: hard pose swap on one frame (no double exposure; `presenter.fade` seconds brings a dissolve back) + squash on every change, breathing, sway, talk bob driven by the mouth schedule, blinks every 2.4-4.2 s
  (never inside a pose crossfade).
- **No dead end**: a spec that breaks the bar is refused before the browser opens (`render.mjs` runs the lint on the rendered range, exit 4); a segment
  that breaks it stops the render at that segment with the first bad timecode (exit 5) and keeps the finished ones.
- **Honest limits**: the changes/min pixel detector counts a spike in frame difference (an object entering is only a spike if it is big); it is
  hard-gated only on windows >= 14 s (the previous window must be cached at the same size). The luma bar uses the margin bands, not the 5 muse-eval points.

## v1.1 changes to how the numbers are measured (4 Nov 2026)
- **Same detector as the references**: the engine's 10 fps / 90x160 series is byte-for-byte muse-eval's `motion.txt` (checked on an 81 s reel: 812 values,
  max difference 0) and the spike rule now uses numpy's median (mean of the two middle values); the old upper-middle median made the gate stricter
  than the tool that measured the references (70 vs 71 cuts on the same reel).
- **No lost boundary step**: each window keeps its last sample, so the step into the next window is part of the rolling 16 s window (a cut exactly on
  a window boundary used to vanish from both: the engine read 38/min where muse-eval read 41). `parity.mjs <mp4>` proves window-wise = whole-video
  (0.0 difference on every 16 s window of the reference reel).
- **Metric gaming is impossible**: a change must move the picture, not only its brightness (content series `mz`, lib/series.mjs).

## Shot profile (21 Dec 2026)
A one-beat 3D b-roll shot (the app's hero3d or repair3d line: one beat, 1 to 15 s, 1080x1920, 30 fps, no audio) is recognised by its structure
(`lib/shot-profile.mjs`: one beat without headline / pose / chips, no chapters, no counter, no narration) and gets a lighter check set instead of the reel bar.
Its numbers live in `bar-shot.mjs`, never in `bar.mjs`: `barHash()` is unchanged, `barHash('shot')` adds the shot numbers, so only shot windows are gated again when they change.
A spec can opt out with `lint.profile` set to `v1` or `v2` (then it is judged as a reel).

| Check | Reel bar | Shot profile |
|---|---|---|
| Lint | chapter, pose, headline, pacing rules (CHAPTER, POSE, HEADLINE, CHANGES, GAPSPAN ...) | SHOT-SIZE, SHOT-FPS, SHOT-DUR, SHOT-THEME, SHOT-SCENE (scene file must be the hero3d or repair3d template), SHOT-PARAMS, SHOT-SEAT (a repair3d contact time must be a whole frame at 30 fps, so the sound and the picture meet on the same frame, and must leave the frames the latch needs to close), SHOT-CONTACT (a repair3d beat must list a sound event on the contact frame), plus the shared SPEC / ORDER / GAP / PLACEHOLDER / SCENE / EVENT rules |
| Motion mean | >= 6 | **>= 0.3** |
| Longest still run | <= 1.0 s | **<= 1.5 s** |
| Lowest 2 s, rolling changes/min, presenter checks, headline checks | enforced | not checked (the lowest 2 s is recorded in the metrics) |
| Background luma, blank frame, text boxes | enforced | enforced |
| On screen | presenter, headline, tracker, chapter strip, grain | presenter, headline, tracker and strip hidden (`hide` session option); grain stays |

A window shorter than 1 s (the tail of a shot of 8.03-8.15 s is 1-4 frames, which have no 10 fps motion step: the mean would read 0) is not judged on the motion mean.
The still run is carried from window to window (`stillIn` in the window manifest of a shot), so a frozen shot fails once its total frozen length passes 1.5 s whatever the window size (`--seg 0.5` used to hide it: only the window before was counted).
SHOT-CONTACT: a repair3d beat must list a sound event on the contact frame (`add 2.5 to events`); `lib/sfxcues.mjs` marks that event `pin: true` with the id `<beat>-contact`, so no neighbour can collapse it and the click lands on the frame the part touches.
The latch limit: the contact must leave `ceil(LATCH_S * fps)` frames (6 at 30 fps, `LATCH_S` is exported by `templates/repair3d.js`) before the last frame, or the picture ends with the latch open (SHOT-SEAT, "the latest seat is ..."); `latestSeat(duration, fps)` in `lib/repair-seat.mjs` is the same limit for a caller that picks the seat.
SHOT-SEAT and SHOT-CONTACT judge any beat whose scene file is the repair3d template, in a shot and in a normal reel (the render-range lint of `render.mjs` is `lintSpec`), not only under the shot profile.

Where the shot numbers come from (first measured hero3d render, 9 s, 21 Dec 2026): motion mean 0.77/255 (lowest 2 s 0.66), longest still run 0.5 s, luma 0.893 (paper).
repair3d, one real render (21 Dec): motion mean 0.9 (lowest 2 s 0.71), longest still 0.5 s, luma 0.893; hero3d: see above.
The film grain redraws 10 times a second, so a scene frozen with a live grain still reads about 0.5 (paper bands 0.47-0.64), and a clip with no change at all reads 0.000.
**Honest limit**: a frame-wide motion number cannot tell "grain only" from "slow camera" with a margin, so the shot floors fail only a DEAD render (time not advancing), never a living shot. A band-versus-margin motion check is the idea if a frozen 3D scene must be caught.
This matters because the app renders shots with `--gate on`: a floor that failed a good preview would cost more than a frozen scene with grain slipping through. The numbers rest on one hero3d sample;
the in-app repair3d render re-checks them. `test/shot-gate.test.mjs` pins the two ranges (floor under the grain level, still limit above the measured run).
**Known limit (brightness flicker)**: an empty paper gradient whose brightness alternates by a few RGB levels (no object, no camera, no grain) passes the shot gate, because the motion number counts a whole-frame brightness change as movement. A brightness-invariant measure was tried (subtract each frame's mean luma before differencing; the content series `mz`): on synthetic clips it did not separate the flicker (mean-subtracted motion 0.14-0.26 after H.264, `mz` 0.057) from the grain-level living clip (0.51 and 0.044) with a margin around the 0.3 floor, and no real hero3d / repair3d render was available to show their numbers stay above a new floor. The gate is therefore unchanged; `test/shot-gate.test.mjs` pins today's behaviour. Next step if it must be caught: measure the mean-subtracted motion on one real hero3d and one real repair3d render first.
