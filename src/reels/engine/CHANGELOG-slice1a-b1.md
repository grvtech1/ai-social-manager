# Slice 1A, B1: exact range preview in the 3D runner (24 Nov 2026)

Runner side only. The app job, its UI and the vendored copy in the app are B2 (not part of this change).

## New
- `preview.mjs <spec> --range a:b [--audio f.wav [--audio-mode full|pretrimmed]] [--run-dir d] ...`: an exact range preview. Picture, audio and display clock
  start at the range start; cached windows are reused; output only in `<scratch>/<reel id>/runs/range/`. See README "Exact range preview".
- `lib/range.mjs`: `resolveRange`, `snapDur`, `frameTime`, `frameCountProblem`, `AUDIO_MODES`, `audioMode`, `audioFilter`, the same contract as the Stage
  engine's `render/range.mjs` + `core/timeline.js` snapDur (Slice 0): the range is checked against the reel length on its frame grid. No `resolveFps`: the 3D fps
  comes from the spec.
- `lib/preview.mjs`: `previewPaths` (links resolved), `previewAudio`, `lockRunDir` (one writer per run folder, Stage's takeLock), `muxArgs`, `muxPreview`.
- `preview.mjs` refuses `--range` / `--audio` / `--audio-mode` / `--run-dir` without a value (usage) instead of falling back to a default.
- `lib/result.mjs`: `preview.mjs` is a boot tool (a broken settings file still ends with RESULT `usage`).
- Tests: `test/range.test.mjs`, `test/preview.test.mjs`, `test/browser.preview.test.mjs`, fixture `test/fixtures/range.spec.json` + `test/helpers/range-fixture.mjs`.

## Fixed
- `assemble --exact` (and so `render --exact` and `make --from/--to`): the cut used an output seek half a frame early, so for some starts (e.g. frame 15
  at 30 fps) the first frame sat at pts 1/fps instead of 0 in the assembled file. It now cuts by frame index (`trim=start_frame:end_frame,setpts=PTS-STARTPTS`):
  the same decoded frames, the clock from 0. The full (non-trimmed) assemble is unchanged.

## Unchanged (checked)
- `render.mjs`, `make.mjs`, `mux.mjs`, `assemble.mjs` (the CLI), the window keys, the page: no diff. A full render of the fixture at main and at this branch
  gives byte-identical outputs (see the report). `make --print-plan` prints the same commands at main and on this branch, both for a full run and for a range
  run (the range run adds `--from/--to` to render and assemble and `--exact` to assemble, as it did before).

## Known (not changed here)
- `make.mjs --from/--to` still writes the range result to the same `<name>.mp4` as a full make and cuts the audio by the raw `--from` seconds; use `preview.mjs` for range previews.
- On a fresh render, frames 18-29 of the fixture's first window come out in one of two byte variants (MAD 0.02/255) at main and on this branch alike.
