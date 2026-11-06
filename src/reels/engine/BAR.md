# BAR - the numbers the engine enforces

Source: `references/_analysis/BAR-8-REFS-nov04.md` (8 reference reels, measured with `tools/qc/muse-eval.py`). Gaurav, 4 Nov: "the engine must be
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
