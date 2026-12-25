# Reel engine (kit v3 runner)

One engine for every @aipop_up 3D reel: a spec file in, a gated 1080x1920 30 fps mp4 out. No project words live here; a reel keeps only its
spec, its scene modules and its audio. The bar it enforces is in `BAR.md` (numbers) and `bar.mjs` (code).

```
make.mjs <spec>:  lint-spec --> render.mjs (window cache) --> gate per window --> assemble.mjs (stream copy) --> mux.mjs (finalize) + muse-eval --> review.mjs --> report.md
render.mjs: (browser: page/engine.js, seek per frame) --> png/jpeg pipe --> ffmpeg x264 --> <scratch>/win/wNN-<key>.mp4 (kept, keyed by content)
mouth-schedule.mjs (Rhubarb cues -> out/mouth.json)   sheet.mjs (0.5 s contact sheet)   gpu-test.mjs / regress.mjs / parity.mjs / lock-status.mjs
```

## Start here: a new laptop, or the first day after a swap

Run these from this folder, in this order. Each of them ends with a `RESULT` line (`lock-status.mjs` only with `--json`; see "The RESULT line").

1. `node doctor.mjs` - prints every path the runner resolved and whether it exists, the versions of puppeteer-core, Chrome, Python and Rhubarb, and which `REEL_*` variables are set. Exit 0 = everything is there; exit 1 = something is MISSING (fix it in `local.settings.json` or with the `REEL_*` variable named in "Configuration"). It starts no browser and changes nothing.
2. `node gpu-test.mjs <spec>` - once per machine, and again after a Chrome, GPU driver or flag change. It renders 20 frames under SwiftShader and under d3d11, compares them, and stores the verdict for THIS machine. Until it has run, `--gpu auto` takes the slow SwiftShader path (about 3x slower) and says so in a loud line. `node gpu-test.mjs --check` later (about 10 s, UNVERIFIED by the doc writer) tells you whether the stored verdict still matches. See "GPU verdict". It waits for the render lock itself (no render may be running).
3. `node lock-status.mjs` - must say `free` (exit 0): nobody renders and step 2 released the lock. See "Locks".
4. `node make.mjs <spec> --reel-id <id> --dry-run` - lint plus the render plan (windows cached / to render, the gpu path, the minutes), no rendering. See "Reel id".
5. The first browser run on a machine, and the first one after this folder was renamed, also rebuilds the asset cache (cleaned poses + typeface, about 10 MB; ESTIMATED 15-45 s) before the first window. See "Crash safety and caches".

## v1.3b in one paragraph (19 Nov 2026, runner-next only; not in the app)
The page-side batch, every option OFF by default: reaction props (`presenter.props` + `presenter.propEvents`, `page/reactprops.js`), an idle scale for the rig's breathing and sway (`presenter.idle`, 0-1), a spring pop for `at` chips (`motion.chipPop: "spring"`, `popIn` in `page/util.js`), `cam()` exported from `page/motion.js` (and used by `templates/loopend.js`), the mouth slice of the window key spanning 1 s at any fps (60 fps), a mouth schedule made at another fps rebuilt or refused, and the voice mouth capped at 10 changes/s (was 8). With no option set the pictures are byte-identical to v1.2-p0 on SwiftShader (`CHANGELOG-v1.3b.md` has the regression numbers). Because page files changed, **every window key changes once, so each reel renders once more** (as in v1.2-p0); `barHash()` is unchanged. `lint-spec` refuses bad values of the new keys [V13].

## v1.2-p0 in one paragraph (5 Nov 2026)
Same pictures as v1.1 (second pixel gate, `AI-PopUp-review/R3-P0-GATE-AFTER2/README.md`: SwiftShader output is byte-identical to v1.1; d3d11 output is not byte-deterministic, see "GPU verdict"), hardened for agent use: every tool ends with a machine-readable `RESULT` line; spec paths are sanitized and the local server and Chrome are contained; locks notice a reused pid and a reboot; a window or video counts only when its size and sha256 match; window keys come from file CONTENT (a `touch`, a copy or a restored backup keeps them); the GPU choice is a per-machine verdict; every machine path is a setting. The list of changes is `CHANGELOG-v1.2-p0.md`. Two things happen once: **every window key changed, so each reel renders once more**, and the first browser run rebuilds the asset cache.

## v1.1 in one paragraph (4 Nov 2026)
The reel is cut into **absolute 8 s windows** (window k = [8k, 8k+8) s, whatever range you ask for). Each window is cached under `<scratch>/win/` with a
**content key** (`lib/segkey.mjs`): the beats it shows (+ the outgoing beat of a running transition), the pose / blink / counter / mouth state in force, the
shared sections, the engine page code, the full ES-import closure of every scene it shows (`lib/importgraph.mjs`, + spec assets named there) and the
encoder / preview settings. Edit a helper that one chapter imports and only that chapter's windows re-render (measured on the 81 s reference reel:
the balance-scale helper -> 1 of 11 windows, whole `make --preview` 42 s instead of a 13-36 min full render; nothing changed -> 14 s). `--preview`
renders 540x960 at ~8-10 frames/s on d3d11 (the whole 81 s reel in 4.7 min) for polish and jury loops; full size runs ~4 frames/s on d3d11, which
`--gpu auto` picks when this machine has a matching verdict (rule in `lib/gpu.mjs`, see "GPU verdict"). Renders queue FIFO (`lib/queue.mjs`), nobody starves, a dead or reused owner is detected (see "Locks, queue and free space").

## Commands (run from this folder, `node <script> <spec> ...`)

Tools that open Chrome and take the render lock: `render.mjs` (and so `make.mjs`), `still.mjs`, `sheet.mjs`, `regress.mjs`, `gpu-test.mjs` (both modes) and `lint-spec.mjs --probe`. Everything else is lock-free. Tools that end with a `RESULT` line are marked (R).

| Script | What it does |
|---|---|
| (R) `make.mjs <spec> [--reel-id id] [--preview] [--from s --to s] [--gate on\|warn\|off] [--gpu auto\|swiftshader\|d3d11] [--lock-wait min] [--no-fx-lock] [--allow-outside-paths] [--dry-run] [--print-plan] [--prune] [--seg s] [--crf n] [--preset p] [--motion off] [--shot png\|jpeg] [--scratch dir] [--out-dir d] [--name n] [--no-finalize] [--skip mux,review] [--strict-review]` | The whole pipeline in one command, resumable: lint, render (only changed windows), assemble, mux (+ muse-eval), review; writes `<name>-report.md` next to the video (default folder `<scratch>/<reel id>/make/`). `--reel-id`, `--lock-wait`, `--gate`, `--gpu`, `--prune`, `--no-fx-lock` and the key flags are handed to the children; `--allow-outside-paths` goes to lint, render and assemble. `--print-plan` prints the child commands (`PLAN <stage>: node ...`) and exits: nothing runs, nothing is written. `--dry-run` = lint + `render --dry-run` (plan, gpu path, minutes) and stops; it still creates the `make` folder and writes the report file. Exit 0 ok, 2 usage / spec (`spec_invalid`, `spec_path_outside`), 3 disk low, 10 lint, 20 render stage (`render_failed`, `browser_launch_failed`, `page_error`, `page_network_blocked`, `tool_missing`, `file_locked`), 21 gate, 30 assemble, 40 mux, 50 review flags (only with `--strict-review`), 75 engine busy, 1 internal, 130 interrupted. |
| (R) `lint-spec.mjs <spec> [--range a:b] [--strict] [--probe] [--json] [--no-scan] [--allow-outside-paths]` | Pre-render bar check, a few seconds, no browser. Exit 0 ok; 1 = the lint found errors (`lint_failed`); 2 = the spec could not be used (`spec_invalid`: missing file, broken JSON, wrong type such as `"beats":"oops"`; `spec_path_outside`; `usage`). v1.1 authoring rules (PAYOFF, STALEHEAD, NAMEDSRC, CHIPSPOIL, THEMEFLIP, FLIPDENSITY, POSECOUNT, RAMP) are warnings, errors with `--strict` or `lint:{strict:true}`; `--probe` adds HEROEMPTY + PROPREV through one browser session without screenshots (about 1 min; it takes the render lock, so it can end `engine_busy` 75; wait length from `REEL_LOCK_WAIT_MIN`). A beat waives a rule with `lintOk:["CODE"]`. `--json` prints the lint result as one JSON line and THEN the RESULT line. See AUTHORING.md. |
| `review.mjs <mp4> <spec> --out dir` | From an already rendered mp4, no browser (81 s reel: ~80 s): contact sheets with time on every tile, 0.1 s strips around every beat start and sub-event, 1:1 crops (headline, hero, presenter, chips), and flags STILL / LOW2S / FLASH / HARDFLIP in review.md + flags.json. Exit 1 = flags (advisory). |
| `new-reel.mjs <name> --timeline tl.json [--vo --mix --sources]` | Starts a reel: draft spec (chapters, beats, headlines, events, themes, poses; strict lint, lints clean), one scene per beat from `templates/scene.js` (renders at once), sources stub, closed-mouth schedule, a brief per chapter. |
| `merge.mjs <project> [--write]` | Merges per-chapter working copies `reel.<chapter>.spec.json` into the master by time ownership; checks contiguity, placeholders, scenes, shared sections; backs up the skeleton once. |
| (R) `render.mjs <spec> (--out f.mp4 \| --windows-only \| --dry-run) [--from s --to s] [--reel-id id] [--preview] [--exact] [--prune] [--gpu auto\|swiftshader\|d3d11] [--gate on\|warn\|off] [--no-lint] [--lock-wait min] [--no-fx-lock] [--allow-outside-paths] [--seg s] [--crf n] [--preset p] [--shot png\|jpeg] [--motion off] [--scratch dir]` | Renders only the windows whose key changed, gates each (a failed gate stops the run, the finished windows stay cached), assembles when `--out` is given (outward to whole windows; `--exact` trims). `--dry-run` prints the plan and the minutes estimate and builds nothing (it does not run Rhubarb; reading an old v1.1 window may backfill its manifest). Exit 0 ok, 1 (`render_failed`, `browser_launch_failed`, `page_error`, `page_network_blocked`, `tool_missing`, `file_locked`, `spec_invalid`, `spec_path_outside`, `usage`, `internal`), 3 `disk_low`, 4 `lint_failed`, 5 `gate_failed` / `gate_carried`, 75 `engine_busy`, 130. Bad numbers (`--from abc`, `--lock-wait x`) and `--gpu bogus` are `usage`. |
| (R) `assemble.mjs <spec> --out f.mp4 [--from s --to s] [--reel-id id] [--preview] [--allow-stale] [--exact] [--seg s] [--scratch dir] [--allow-outside-paths]` | Stitches cached windows by stream copy into `<out>.part.mp4`, checks frame counts and codec parameters, then renames. Refuses with the list of missing/stale windows (RESULT `badWindows`). It must get the same key flags as the render (`--preview`, `--seg`, `--crf`, `--preset`, `--motion`, `--shot`, `--reel-id`, `--scratch`) or it looks for other windows; `make.mjs` does that for you. Exit 0, 1 (`assemble_missing`, `assemble_failed`, `file_locked`, spec/usage errors), 3 `disk_low` (system drive or the drive of `--out`). |
| (R with `--json`) `lock-status.mjs [--json]` | Who holds the render lock, who waits, for how long, dead or reused processes, the effects lock. Text mode has NO `RESULT` line; exit 0 free / 1 busy. `--json` prints one JSON line `{ state, boot, holder, fx, fxFile, lockDir, queueDir, queue }` and then a RESULT line. See "Locks". |
| `parity.mjs <mp4>` | Window-wise gate changes/min vs the whole-video detector on every 16 s window (must agree within 2). |
| `mouth-schedule.mjs <spec> [--out file] [--cues cues.json] [--rerun] [--allow-outside-paths]` | Rhubarb (`-r phonetic`) cues of `mouth.vo` -> 3-state schedule -> gate -> `spec.mouth.schedule` (default `out/mouth.json`). Strict spec load; the schedule may only be written inside the spec folder or the runner `out/` folder. The cues are kept per voice in `out/rhubarb-cues-<first 12 hex of the voice sha256>.json`; `--rerun` forces Rhubarb. The schedule carries `voSha` (the voice content it was made from) unless you pass your own `--cues` file. No RESULT line; exit 0 / 1. |
| `sheet.mjs <spec> --out dir [--every 0.5]` | Contact sheet of the whole timeline: 540x960 tiles, beat name + measured numbers on each. |
| `gate-segment.mjs <seg.mp4> --spec <spec> --from s` | The per-window gate on any mp4 (also what `render.mjs` calls). |
| (R) `preview.mjs <spec> [--range a:b] [--audio f.wav [--audio-mode full\|pretrimmed]] [--run-dir d] [--preview] [--seg s] [--gate on\|warn\|off] [--gpu ...] [--no-lint] [--lock-wait min] [--no-fx-lock] [--scratch dir] [--reel-id id] [--allow-outside-paths]` | Exact range preview (Slice 1A, see "Exact range preview"): picture, audio and clock all start at the range start. Renders only the missing windows, cuts to the exact frames, cuts the audio to the same frames; writes only `<scratch>/<reel id>/runs/range/preview.mp4` (+ `preview-video.mp4`). Exit 0, 1 (usage / spec / render / assemble / mux codes, render column of the RESULT table), 3 `disk_low`, 4 `lint_failed` (render's lint, unless `--no-lint`), 5 gate, 75 `engine_busy` (render lock, or another preview writing the same run folder). |
| `mux.mjs <video> <spec> --out f.mp4 [--finalize]` | Adds `spec.audio.mix` (trimmed, never remixed), prints LUFS / true peak, runs `tools/qc/muse-eval.py`. |
| `still.mjs <spec> --at 2.9,17.7 --out dir` | Single frames + frame reports (what the gate reads). |
| `regress.mjs <spec> --ref dir` | Pixel diff against approved stills (floor off = pure look, floor on = what ships). |
| (R) `gpu-test.mjs <spec> [--frames 20] [--seq 60] [--lock-wait min] [--allow-outside-paths]` / `gpu-test.mjs --check [--lock-wait min]` | Full: SwiftShader vs d3d11, frames/s + per-frame pixel diff; writes the verdict for this machine to `<SHARED_DIR>/reel-engine-gpu.json` and the report to `out/gpu-test.json`. The 20 test frames sit at fixed times between 1 s and 66.5 s (the reference reel is 81 s); how a spec shorter than that behaves is UNVERIFIED. `--check`: launches d3d11 once with no frames (takes the lock) and compares identity, renderer and Chrome version with the stored verdict; exit 0 verified, 1 `gpu_unverified`. See "GPU verdict". |
| (R) `doctor.mjs` | The first command on a new machine (see "Start here"). Exit 0 / 1; RESULT code `ok`, `tool_missing` (lists `missing`) or `usage` (bad settings file). |
| `run-tests.mjs [--no-browser]` | All tests in `test/` (node:test). Browser tests take the render lock. See "Tests". |

## Exact range preview (Slice 1A, B1, 24 Nov 2026)

`node preview.mjs <spec> --range 20.5:27.3 --reel-id <id> --preview` makes a preview of exactly that part of the reel. Same contract as the Stage engine's
`render/range.mjs` (Slice 0), so the app can treat both engines alike:

1. **Range** (`lib/range.mjs`, pure): `resolveRange(text, { dur, fps })` -> frozen `{ f0, f1, frames, start, end }`. `text` is `"a:b"` in seconds (`undefined`/`null` =
   the whole reel); `dur` is the reel length on its frame grid, `snapDur(dur, fps)` = `round(dur*fps)/fps` (as Stage's `core/timeline.js`; `preview.mjs` passes
   `snapDur(specDuration, fps)`, so 63.82 s at 30 fps accepts an end of 63.8333 and refuses 63.84); frames are whole: `f0 = round(a*fps)`, `f1 = round(b*fps)`, end-exclusive, `start = f0/fps`, `end = f1/fps`. Refused (an `Error` whose
   message starts `--range`): not `a:b`, a part that is not a plain number >= 0 (`-1`, `1e1`, `NaN`), end <= start, end beyond the reel, shorter than one frame.
   `fps` is the spec's (`specFps`; there is no `--fps` flag, so Stage's `resolveFps` has no counterpart). Also exported: `frameTime(range, i, fps)` =
   `(f0 + i)/fps`, `frameCountProblem(n, total)` (null or `"frame count n != total"`), `AUDIO_MODES` = `['full', 'pretrimmed']`, `audioMode(mode, audio)`
   (default `full`; a mode without an audio file or an unknown mode throws), `audioFilter(range, mode)` (`full`: `atrim=start=<start>:end=<end>,asetpts=PTS-STARTPTS,apad`;
   `pretrimmed`: `apad`).
2. **Checks first**: the range, the audio (`--audio`, else spec `audio.mix`, else spec `audio.voice`, else none; a named file must exist) and the run folder
   are checked before the render lock, a browser or an encoder; a bad request is RESULT `usage` (exit 1) and writes nothing. `--range`, `--audio`, `--audio-mode`
   and `--run-dir` without a value (last token, or followed by another `--flag`) are `usage`, never a default. Then the run folder is created and locked
   (`lockRunDir`: `<dir>/.lock` written exclusively with the pid; a live holder = `engine_busy`, a dead or garbage one is taken over; a folder that cannot be
   created or written = `usage`), still before any render.
3. **Windows**: `render.mjs --windows-only --from <start> --to <end>` with the same key flags as `make.mjs`, so the window cache is shared: cached windows are
   reused, only missing or changed ones render (RESULT `windows` = `{ total, cached, rendered }` of that child).
4. **Picture**: the windows are stitched and cut to exactly `frames` frames, first frame = reel frame `f0`, frame times `i/fps` from 0 (`lib/assemble.mjs` exact).
5. **Audio**: mode `full` cuts the audio to `start..end` (the SAME snapped frames), mode `pretrimmed` takes the file as it is (it must already start at the
   range start); both are padded and the mux ends on the last video frame (`-shortest`); the picture is stream-copied. No audio = a picture-only file.
   An older `preview.mp4` is removed before the mux, so a failed preview never leaves the previous range under that name.
   No loudness finalize, muse-eval, qc2 or review (that is `make.mjs`).
6. **Isolation**: writes only `<scratch>/<reel id>/runs/range/preview.mp4` and `preview-video.mp4` (or `--run-dir d`; `make/`, `win/`, inside `win/` and the reel
   scratch itself are refused, links resolved through the nearest existing parent). The last make output and the cached windows are never rewritten (a missing window is added to the cache like any render).

RESULT (tool `preview`) adds `range` = `{ f0, f1, frames, start, end, fps }`, `audio` = `{ mode: 'full' | 'pretrimmed' | 'none', file }`, `windows`, `gpu`, `lock`,
and `outputs: [{ kind: 'preview', path, bytes, sha256 }]`; a render failure carries the child's code and its RESULT as `child`. Library pieces for a caller
that does its own orchestration: `lib/preview.mjs` `previewPaths({ scratch, runDir })`, `previewAudio(S, { audio, mode })`, `lockRunDir(dir)` -> `release()`,
`muxArgs(...)`, `muxPreview({ video, audio, range, out })` (`mux_failed`; `tool_missing` when ffmpeg / ffprobe are not there).
Measured on the test fixture (`test/browser.preview.test.mjs`, 30 fps): sound origin error 0.02-0.04 ms, frame count, pts and container duration exact. The audio
stream can end up to one AAC frame (1024 samples = 21.3 ms at 48 kHz) before the picture because of `-shortest` (measured 5.3 and 20 ms); at 30 fps that is less
than a frame, at 60 fps (16.7 ms frames) it can be more than one frame.

## The RESULT line

Every tool marked (R) above ends its stdout with one line, the last non-empty line:

```
RESULT {"v":1,"tool":"render","ok":true,"code":"ok","exit":0,"retryable":false,"message":"1 window(s) rendered","spec":"<abs path>","reelId":"<reference>","windows":{"total":11,"cached":10,"rendered":1},"gpu":{"requested":"auto","used":"d3d11","verified":true,"slowPath":false,"renderer":"ANGLE (...)","reason":"verdict"},"lock":{"waitedS":0},"outputs":[],"secs":81.3,"warnings":[]}
```
(The shape comes from `lib/result.mjs` and `render.mjs`; the values are illustrative, not a captured run.)

Rules:
- **Last non-empty line, ASCII only, at most 8192 characters.** Non-ASCII is written as `\uXXXX`. A longer line is cut step by step (arrays to 50 / 10 / 3 / 0 entries, long strings shortened) and gets `"truncated":true`; if it is still too long only `v, tool, ok, code, exit, retryable` and the first 200 characters of `message` remain.
- **Take the LAST line that starts with `RESULT `.** `make.mjs` prints the output of each child tool, including each child's own RESULT line, so a make log holds several; only the last one is make's. `lib/result.mjs` exports `parseResult(text)` for this.
- **No RESULT line at all means the process was killed** (power loss, `taskkill /F`, Task Manager). Any other way out writes one: a throw or `process.exit(n)` inside a library becomes `internal` (exit code 3 becomes `disk_low`), Ctrl+C / SIGTERM becomes `interrupted` (130). A bad settings file (unknown key, broken JSON, wrong type, or a `REEL_SETTINGS` file that does not exist) is `usage` (render 1, make 2, lint-spec 2, assemble 1, lock-status 1, gpu-test 1; doctor reports it itself).
- **`exit` is the process exit code** (except `lock-status --json`, below). Read `code` and `retryable`, not only the exit code: render exit 1 stands for many different codes.
- **No RESULT line:** `mouth-schedule`, `mux`, `review`, `sheet`, `still`, `regress`, `parity`, `gate-segment`, `merge`, `new-reel`, `run-tests`, and `lock-status` without `--json`.
- **The lock-status exception:** `lock-status --json` exits 0 when the lock is free and 1 otherwise (held, stale or the effects lock held). In the last case the RESULT code is `engine_busy` but `exit` is 1, not 75, because it is a query.

Fields: `v` (1), `tool` (`make`, `render`, `lint-spec`, `assemble`, `lock-status`, `gpu-test`, `doctor`), `ok`, `code`, `exit`, `retryable`, `message`, then what the tool knows: `spec` (absolute path), `reelId` (the folder name under the scratch base), `windows` `{total, cached, rendered}` (always this object), `gpu` `{requested, used, verified, slowPath, renderer, reason}`, `lock` `{waitedS}`, `outputs` `[{kind, path, bytes, sha256}]` (kinds `video`, `final`, `report`, `gpu-verdict`, `gpu-report`), `secs`, `warnings` `[{code, msg}]`, `truncated` (only when cut). `make` adds `stage` (the stage that stopped it, or `done`), `child` (the RESULT of the failing child) and, with `--print-plan`, `plan`. Failure RESULTs add details: `engine_busy` -> `reason` (`lock-held` or `fx-lock`), `fx`, `holder` `{text, pid, host, since}`, `holderAlive`, `position`, `queueLength`, `waitedMin`; `disk_low` -> `drive`, `freeMB`, `minMB`; `gate_failed` -> `failures` `[{check, t, msg}]`; `gate_carried` -> `carried` (window numbers); `lint_failed` -> `lint` `{errors, warnings}`; `page_network_blocked` -> `urls`; `assemble_missing` / `assemble_failed` -> `badWindows` (window numbers; not `windows`); `spec_path_outside` -> `issues` `[{field, path, reason}]`; `file_locked` -> `src`, `dst`, `tries`, `errno`; `tool_missing` -> `tool`; doctor -> `missing`.

`make` takes the code and message of the failing child's own RESULT (so a lock wait that timed out inside render is `engine_busy` 75, a failed gate is `gate_failed` 21, a spec problem is `spec_invalid` 2); when the child left no RESULT it falls back to the stage (lint `lint_failed` 10, render `render_failed` 20, assemble `assemble_failed` 30, mux `mux_failed` 40, review `review_flags` 50). On success `make` lists `outputs`: `video`, `final` (only when the mux stage ran, with the bytes and sha256 that mux printed in its `mux output:` line) and `report`; `windows`, `gpu` and `lock` are copied from the render child.

The table below is `CODES` in `lib/result.mjs`. `-` = this tool never reports that code (the number a tool without its own column would use is in brackets).

| code | lint-spec | render | assemble | make | retryable | meaning |
|---|---|---|---|---|---|---|
| `ok` | 0 | 0 | 0 | 0 | no | done |
| `usage` | 2 | 1 | 1 | 2 | no | bad flag, bad number, missing argument, bad settings file |
| `spec_invalid` | 2 | 1 | 1 | 2 | no | spec missing, broken JSON (spec or timeline), wrong type or shape, bad `--reel-id` |
| `spec_path_outside` | 2 | 1 | 1 | 2 | no | a spec path is refused by the sanitizer, or a scene import / asset leaves the reel folder (`--allow-outside-paths` is the only override) |
| `lint_failed` | 1 | 4 | - | 10 | no | the spec breaks the bar; fix the spec |
| `render_failed` | - | 1 | - | 20 | no | encoder or other render error |
| `browser_launch_failed` | - | 1 | - | 20 | no | Chrome did not start |
| `page_error` | - | 1 | - | 20 | no | a scene or the engine page threw (the page's own message is in `message`) |
| `page_network_blocked` | - | 1 | - | 20 | no | a scene tried to reach a network address (`urls`) |
| `tool_missing` | - | 1 | - | 20 | no | Chrome, puppeteer-core, ffmpeg, ffprobe, python or Rhubarb not found; run `node doctor.mjs` (the ffmpeg / ffprobe calls inside `assemble` itself still report `assemble_failed`) |
| `gate_failed` / `gate_carried` | - | 5 | - | 21 | no | a window failed its gate / a window accepted earlier with `--gate warn` is carried into a `--gate on` run |
| `assemble_missing` / `assemble_failed` | - | - | 1 | 30 | no | windows missing or stale / concat or check failed |
| `mux_failed` | - | - | - | 40 | no | mux failed |
| `review_flags` | - | - | - | 50 | no | review flagged tiles (only with `--strict-review`) |
| `disk_low` | (3) | 3 | 3 | 3 | **yes** | under 600 MB free on the system drive or the scratch / output drive |
| `engine_busy` | 75 | 75 | (75) | 75 | **yes** | the render lock or the effects lock was not free within `--lock-wait` minutes |
| `file_locked` | (1) | 1 | 1 | 20 | **yes** | a rename still failed after ~9.5 s of retries (usually a virus scanner holds the file) |
| `gpu_unverified` | - | - | - | - | no | `gpu-test --check` only (exit 1): this machine has no matching verdict |
| `interrupted` | 130 | 130 | 130 | 130 | no | Ctrl+C / SIGTERM |
| `internal` | 1 | 1 | 1 | 1 | no | a bug in the engine (an uncaught throw) |

`retryable: true` means the SAME command may succeed later without any change to the spec (free disk space, wait for the lock). Everything else needs a change first.

Warning codes seen in `warnings`: `gpu_unverified` (any render whose verdict does not match: the render still succeeds, on the slow path), `gpu_renderer_mismatch`, `gpu_fallback`, `chrome_no_sandbox`, `spec_path_outside` (one per path allowed with `--allow-outside-paths`), `stale_windows` (assemble `--allow-stale`), `puppeteer_pin` (doctor).

## Reel id (`--reel-id`)

The window cache of a reel is the folder `<scratch base>/<reel id>/` (windows in `win/`, make output in `make/`). Without the flag the id is the spec folder's name (characters other than letters, digits, `.`, `_`, `-` become `_`) plus 6 hex of the sha1 of the lower-cased spec path, for example `<reference>-97439e`. Moving, renaming or copying the reel folder therefore starts a cold cache.

- `--reel-id <id>` replaces that name. It is a CLI flag only; a spec cannot choose it. Pass it to `make`, `render` and `assemble` (make forwards it). RESULT `reelId` shows the folder name in use.
- Format `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`: at most 64 characters, starts with a letter or digit, no `..`, no trailing `.` (Windows drops it), and on Windows not a device name (CON, PRN, AUX, NUL, COM1-9, LPT1-9, with or without an extension). On Windows an id that differs from an existing folder in the scratch base only by case is refused, with the existing spelling named. A bad id is `spec_invalid`.
- **Always pass it for a reel whose folder may move or be opened from another path:** `--reel-id <reference>`.
- **Sharing:** two reels given the same id share one folder. They reuse each other's windows, and `--prune` of one deletes the other's windows (the cache only; the windows can be rendered again). Give every spec file its own id, including chapter working copies (for example `<reference>-ch1`).

## A machine without the pinned Chrome (the four settings)

The runner finds Chrome and puppeteer-core only where the kit's own machine keeps them. On any other machine set these four (environment variable, or the key in `local.settings.json`; `node doctor.mjs` prints what is resolved):

| environment variable | settings key | what to give it |
|---|---|---|
| `REEL_PUPPETEER` | `puppeteer` | the `node_modules` folder that holds `puppeteer-core` (pin 25.16.x) |
| `REEL_CHROME` | `chrome` | the `chrome-headless-shell` executable |
| `REEL_SCRATCH` | `scratch` | a folder with room for temporary frames (at least the free-space floor) |
| `REEL_OUT_DIR` | `outDir` | where renders, stills and the cache index go |

Without Chrome or puppeteer-core a render stops with one `tool_missing` error that names these four and what it looked at (`requireBrowserTools` in `lib/paths.mjs`, test `browser-tools-missing.test.mjs`). Example (Windows, a Playwright headless shell and a puppeteer-core install):

```
set REEL_PUPPETEER=C:/tools/render-deps/node_modules
set REEL_CHROME=C:/Users/me/AppData/Local/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-win64/chrome-headless-shell.exe
set REEL_SCRATCH=C:/tmp/reel-engine-scratch
set REEL_OUT_DIR=C:/work/reel-out
```

**Insert on white.** A shot with `params.bg: "white"` (templates/model3d.js, made to be multiplied over a desk's paper) passes the luma gate with a background up to 1.0 (`lumaRange` in `lib/gate.mjs`, paper beats of a shot only); it no longer needs `--gate warn`.

## Configuration

**Precedence:** CLI flag (only where a tool has one: `--scratch`, `--out-dir`, `--out`) > environment variable `REEL_*` > settings file > derived default. A relative `scratch` written in a spec (resolved against the spec folder) sits between `--scratch` and `REEL_SCRATCH`; an absolute spec `scratch` is an error (see "Spec paths").

**Settings file:** `<runner>/local.settings.json`, or the file named by `REEL_SETTINGS` (that file must exist). It is a JSON object of non-empty strings with a FIXED key list (the table below plus the two pins); an unknown key, a non-string or an empty value is a `usage` error. A relative path value is relative to the settings file, not to the current folder. `ffmpeg` and `ffprobe` are command names (looked up on PATH) or full paths, kept as written. There is no `local.settings.json` in runner-next at the time of writing (`node doctor.mjs` shows `(none)`). Example (values are illustrative):

```json
{ "scratch": "E:/reel-scratch", "chromeVersion": "152.0.7977.30", "puppeteerVersion": "25.16.0" }
```

| settings key | environment variable | default |
|---|---|---|
| `outDir` | `REEL_OUT_DIR` | `<runner>/out` |
| `rhubarb` | `REEL_RHUBARB` | `<WORK>/tools/rhubarb/Rhubarb-Lip-Sync-1.14.0-Windows/rhubarb.exe` |
| `museDir` | `REEL_MUSE_DIR` | `<WORK>/presenter/rig/muse` |
| `museRig` | `REEL_MUSE_RIG` | `<WORK>/presenter/rig/muse-rig.js` |
| `fonts` | `REEL_FONTS` | `<WORK>/../ai-social-manager/assets/fonts` |
| `vendor` | `REEL_VENDOR` | `<WORK>/reels/_kit3d/vendor-r186` |
| `models` | `REEL_MODELS` | `<kit>/assets/models-cc0` (the CC0 models of the model3d shot) |
| `museEval` | `REEL_MUSE_EVAL` | `<WORK>/tools/qc/muse-eval.py` |
| `sysFont` | `REEL_SYSFONT` | `<WINDIR>/Fonts/arial.ttf` (none off Windows; contact-sheet labels are skipped) |
| `py` | `REEL_PY` | `<WORK>/venv-mp/Scripts/python.exe` (`bin/python` off Windows) |
| `ffmpeg`, `ffprobe` | `REEL_FFMPEG`, `REEL_FFPROBE` | `ffmpeg`, `ffprobe` (PATH) |
| `puppeteer` | `REEL_PUPPETEER` | discovered: the `node_modules` folder that holds puppeteer-core |
| `chrome` | `REEL_CHROME` | discovered chrome-headless-shell executable |
| `sharedDir` | `REEL_SHARED_DIR` | `<SystemDrive>/tmp` on Windows (here `C:/tmp`), `os.tmpdir()` elsewhere |
| `stateDir` | `REEL_STATE_DIR` | `<SHARED_DIR>/reel-engine-state/<RUNNER_ID>` |
| `cache` | `REEL_CACHE` | `<STATE_DIR>/cache` |
| `scratch` | `REEL_SCRATCH` | `<SHARED_DIR>/reel-engine-scratch` |
| `lock` | `REEL_LOCK` | `<SHARED_DIR>/reel-render.lock` |
| `queue` | `REEL_QUEUE` | `<SHARED_DIR>/reel-render-queue` |
| `speedFile` | `REEL_SPEED_FILE` | `<SHARED_DIR>/reel-engine-speed.json` |
| `fxLock` | `REEL_FX_LOCK` | `<SHARED_DIR>/fx-test.lock` |
| `puppeteerVersion` (pin, settings file only) | - | `25.16.x` |
| `chromeVersion` (pin, settings file only) | - | none = the highest version found |

`<WORK>` is the folder three levels above the runner (here `AI-PopUp-work`).

**Other environment variables.** `REEL_SETTINGS` (path of the settings file). Behaviour: `REEL_LOCK_WAIT_MIN` (default 40; `--lock-wait` beats it), `REEL_LOCK_POLL_MS` (default 2000), `REEL_IGNORE_FX_LOCK=1` (do not wait for the effects lock), `REEL_GPU_VERDICT_FILE` (another verdict file; the default is `<SHARED_DIR>/reel-engine-gpu.json`; it is not a settings key and `doctor.mjs` does not list it), `REEL_CHROME_NO_SANDBOX=1` (see "Isolation"). Test only: `REEL_TEST=1`, `REEL_TEST_BOOT_MS`, `REEL_TEST_CRASH_AT` (the last two are ignored, with one warning, unless `REEL_TEST=1` is set too; never set them in a normal shell). Also read: `npm_config_cache`, `SystemDrive`, `WINDIR`, `LOCALAPPDATA`. Not settable: `MIN_FREE_MB` = 600.

**Derived defaults.** `SYSTEM_DRIVE` = `%SystemDrive%` (`/` off Windows). `SHARED_DIR` as in the table: the lock, the queue, the effects lock, the speed file, the GPU verdict and the default scratch all live there, so the live runner, runner-next and older tools exclude each other. `RUNNER_ID` = the runner folder's name + `-` + 6 hex of the sha1 of its real path (here `runner-next-3d735f`). `STATE_DIR` = `<SHARED_DIR>/reel-engine-state/<RUNNER_ID>`; it holds `cache/`, `profiles/` (the throw-away Chrome profiles, `PROFILE_ROOT`) and `mouth-src/` (records of adopted legacy mouth files). The D: auto-detect of v1.1 is gone.

**If the runner folder is renamed or moved** (for example `runner-next` -> `runner` at the swap): `RUNNER_ID` changes, so `STATE_DIR`, `CACHE_DIR` and `PROFILE_ROOT` change. Effects: the asset cache is rebuilt once on the first browser run, and a legacy mouth file is adopted again with one more `WARN legacy mouth schedule ...` line. The old state folder (about 8 MB) is left behind; delete it by hand when you are sure. Window caches, the GPU verdict and the locks do not move (they live in `SHARED_DIR` / the scratch base, and window keys contain no runner path). To avoid the rebuild, pin `stateDir` (settings file or `REEL_STATE_DIR`) to the old state folder; that is a setting change and needs the owner's OK (UNVERIFIED in practice).

**Tool discovery and pins.**
- *puppeteer-core*: scans `<npm cache>/_npx/*/node_modules/puppeteer-core/package.json` (npm cache = `npm_config_cache`, else `%LOCALAPPDATA%/npm-cache` on Windows, `~/.npm` elsewhere). It takes the highest version that matches the pin (default `25.16.x`; `x` matches anything; `25.16.0` and `25` also work). If several `_npx` folders hold that version the lowest folder name wins and a WARNING names `REEL_PUPPETEER` / `puppeteerVersion` as the way to make the choice permanent. None found -> `tool_missing`. An explicit `REEL_PUPPETEER` / `puppeteer` path is trusted as given.
- *Chrome*: scans `~/.cache/hyperframes/chrome/chrome-headless-shell/<platform>-<version>/<any folder>/chrome-headless-shell(.exe)` and takes the highest version, or the one matching `chromeVersion`. Chrome and puppeteer-core versions are part of every window key, so a silent Chrome update (a newer hyperframes download) re-renders every window once: pin `chromeVersion` in the settings file to stay in control.
- *ffmpeg / ffprobe*: on PATH unless set. *Python*: the venv at `<WORK>/venv-mp`. *Rhubarb*: 1.14.0 under `<WORK>/tools/rhubarb`.
- Node: tested on v24.22.1; the lower bound is UNVERIFIED (the code uses `fs.statfsSync`, Node 18.15 or newer).

## Locks, queue and free space

One heavy job at a time. The render lock is a folder (`mkdir` is atomic) behind a FIFO ticket queue.

- Lock folder `<SHARED_DIR>/reel-render.lock/` with `owner.txt`: `<owner text> <ISO time> pid=<pid> start=<ms> boot=<ms> host=<computer name>` (`start` = when that process started, `boot` = when the machine booted, both as ms since 1970; the old runner and other tools still read the leading `pid=`).
- Tickets `<SHARED_DIR>/reel-render-queue/<ms>-<pid>.json` (same fields plus owner and job). Only the oldest live ticket may take the lock. Waiters poll every 2 s and print a progress line each minute.
- The effects workflow's `<SHARED_DIR>/fx-test.lock` is waited for and never touched, unless `--no-fx-lock` or `REEL_IGNORE_FX_LOCK=1`.
- Release deletes the lock only when `owner.txt` still carries our own pid and start. A crash of the owner leaves the folder behind; the next waiter at the head of the queue clears it when it is stale.

**States** (`lock-status`): `free`; `held` (owner process alive and genuine); `stale` (the record can no longer be trusted, see below; the next waiter clears it automatically, `lock-status` only reports it); `legacy-held` (an old-style `owner.txt` without `pid=`; never cleared automatically except by rule (b)). `lock-status.mjs` exits 1 for everything except `free` and `fx` not held.

**A record (lock or ticket) is stale when:**
- (a) its pid is not running; or
- (b) it was written before this boot (its `boot`, or for a legacy lock the folder's time, is more than 120 s older than this boot) - except when the pid is alive and its OS start time is known and matches; or
- (c) the pid is running but the OS start time of that pid differs from `start` by more than 5 s (the number was reused by another program); or
- (d) the pid cannot be inspected (another account or the system: `EPERM`), its start time cannot be read, and the record is older than 6 hours.

Otherwise an unknown start time counts as alive; a live owner whose identity is confirmed is never cleared. The start time is read with `Get-CimInstance Win32_Process` (`CreationDate`) through `powershell.exe` (about 0.5 s per call, cached 60 s per pid, 15 s limit, the pid is checked to be a whole number first), and from `/proc` on Linux. Windows Fast Startup ("Shut down" without a real reboot) keeps the boot time; rule (c) covers that case.

**`--lock-wait <min>`** (`make`, `render`, `gpu-test`; env `REEL_LOCK_WAIT_MIN`; the flag wins): how long to wait for the lock, default 40; `0` = try once. When it runs out the tool ends with `engine_busy`, exit 75, `retryable: true`, and the details of the holder. RESULT `lock.waitedS` counts only the render session's own wait, not a lock round taken earlier to rebuild the mouth schedule. `lint-spec --probe` has no flag; use the env variable.

**Free space.** A heavy job refuses to start with less than 600 MB free on the system drive (the live app lives there) OR on the drive of the scratch folder (assemble: the drive of `--out`): `disk_low`, exit 3, retryable. Frames are never written to disk.

## Spec format (`reel.spec.json`; every path is relative to the spec file)

```jsonc
{
  "version": 1, "title": "...", "fps": 30, "duration": 60, "size": [1080, 1920],
  "timeline": "stage/timeline.json",   // {fps, dur, segs:{chapter:[a,b]}, ev:{name:t}, caps:[{a,b,words:[{t,w}]}]}  (headline words, events, chapters)
  "sources": "research/sources.md",    // every number on screen must appear here ...
  "derived": ["2.5"],                  // ... or be listed here (computed from sourced numbers)
  "audio": { "voice": "voice/vo.wav", "mix": "audio/mix.wav" },
  "mouth": { "vo": "voice/vo.wav", "schedule": "out/mouth.json" },
  "scenes": { "A": "scenes/a.js" },    // scene id -> ES module (served at /reel/...; may import 'engine/util.js', 'engine/props.js', 'engine/kit3d.js', 'three')
  "assets": { "plates/x.jpg": "art/x.jpg" },   // published as /assets/plates/x.jpg
  // no "scratch" here: it is a machine setting (see "Spec paths"); an absolute one is an error, a relative one is read against this folder
  "chapters": [ { "id": "hook", "a": 0, "b": 9.2, "label": "// 01 - setup" } ],   // must equal timeline.segs; label = the strip text
  "counter": [ { "t": 0, "text": "SCORE 1" },                                          // live counter at the strip's right: steps ...
               { "t": 41.6, "t1": 42.4, "from": 90, "to": 100, "dp": 0, "ease": "outCubic", "text": "UNITS {n}" } ],   // ... or ramps (hold their end value)
  "tracker": { "title": "// meter", "icon": "bulb|dot",                               // 1-5 slots, bottom-left; a spark flies from slot.from into the slot
               "slots": [ { "ev": "reveal", "n": "7", "u": "pts", "from": [540, 676] } ] },   // time = timeline.ev[ev] (or "t")
  "motion": { "drift": 1, "parallax": 1, "float": 1, "glint": 1, "bloom": 1, "grain": 1 },   // the floor; 0 switches a part off (also per beat); false = all off
                                                                                        // v1.3b opt-in: "chipPop": "spring" (at-chips pop on popIn; default "linear" = the 0.18 s pop)
  "transition": { "type": "cut", "dur": 0 },                                            // default for beats: cut | wipe | crossfade, dur 0-0.6 s
  "presenter": { "blinks": [ ... ], "fade": 0 },                                       // optional; blinks default = every 2.4-4.2 s; fade = pose dissolve s (0 = hard swap)
             // v1.3b opt-ins: "props": true + "propEvents": [[t, "bulb"]] (reaction props, page/reactprops.js); "idle": 0-1 (breathing + sway scale);
             // v1.3a: "mouthSource": "voice" (mouth from the voice level, <= 10 changes/s since v1.3b). Unset = the v1.2 picture and window keys.
  "beats": [ {
    "id": "b1", "a": 0, "b": 3.1, "theme": "paper|dark", "scene": "A", "params": { },  // params reach the scene as ctx.params
    "headline": { "words": [ { "w": "alpha", "t": 1.522 }, { "w": "beta", "t": 2.626, "key": true, "br": true }, ... ] },
    "pose": "point_viewer", "poseEvents": [ [2.0, "thumbs_up"] ],                     // pose at the beat start, extra changes at absolute times
    "mouth": "schedule|closed|small", "tracker": true, "in": { "type": "wipe", "dur": 0.2 },
    "events": [ 1.4, 2.2 ],                                                           // absolute times of VISIBLE sub-events the scene really has
    "chips": [ { "v": "7 pts", "s": "Source, 2026", "gold": false, "tall": false, "at": 2.4 } ]   // sourced fact chips above the tracker; at = absolute time the chip appears (the time its number is said); none = from the beat start
  } ]
}
```

Rules the lint enforces: beats are contiguous (`b` of one = `a` of the next, first `a` = 0, last `b` = duration); each headline is 2-7 words, one
`key`, at most one `br`, and is a consecutive run of one `timeline.caps` unit with the same spoken `t`; `events` are times where the scene visibly
changes (the lint trusts them, the pixel gate measures them); poses must fit the presenter zone at the locked head scale.

### Spec paths (the sanitizer)

The spec is written by agents, so it is untrusted input. Every path field must be **relative to the spec folder** and stay **inside it**. Checked fields: `timeline`, `sources`, `audio.voice`, `audio.mix`, `mouth.vo`, `mouth.schedule`, every value of `scenes` and `assets`, and `scratch`. A path is refused when it:
- is not a string, or contains a NUL byte;
- starts with `/` or `\` (absolute; `\\server\share` is UNC), or with a drive letter (`C:foo` too), or contains `:` anywhere (drive, or an NTFS alternate data stream);
- has a part that ends in a dot or a space (Windows drops it), or is a reserved Windows device name (CON, PRN, AUX, NUL, COM1-9, LPT1-9, with or without an extension);
- resolves outside the spec folder (`..`), or - after links are resolved - lands outside through a junction or symbolic link (the nearest existing part of the path is checked with its real path);
- is a list where an object is required: `scenes`, `assets`, `audio` and `mouth` must be JSON objects. A list used to hide its paths from these checks while the readers still walked it; it is now refused, and the server never serves a list-form `assets` even with `--allow-outside-paths`.

An absolute `scratch` is an error with its own message: scratch is a machine setting; use the settings file, `REEL_SCRATCH` or `--scratch`. A relative `scratch` is allowed and is read against the spec folder. A scene import or an asset named in scene code must also stay inside the reel folder (render and assemble stop with `spec_path_outside` when computing the window keys). Beat ids must match `^[A-Za-z0-9_-]{1,64}$` (lint error `SPEC`): `review.mjs` turns them into file names.

**Strict and warn tools.** `make`, `render`, `assemble`, `lint-spec`, `gpu-test` and `mouth-schedule` load the spec strictly: a bad path ends the run with `spec_path_outside` before any file is read. `mux`, `review`, `sheet`, `still`, `regress`, `gate-segment` and `new-reel` only print a `WARNING: spec path ...` line per bad path and go on.

**`--allow-outside-paths`** (CLI only; a spec can never grant it to itself) turns the strict errors into warnings: one `WARNING: spec path ...` line per path on stderr and one RESULT warning `spec_path_outside` each. It also lifts the server's containment for `assets` and the mouth file, so use it only for a spec you trust. `make` hands it to lint, render and assemble. **The reference reel needs it until its spec is migrated** (`<reference>` below is the folder name of the 81 s reel under `reels/`; the "no project words" test keeps its name out of this folder): `<reference>/reel.spec.json` (and `reel.ch1`-`ch5.spec.json` and the skeleton) have two issues each - `mouth.schedule` = `../_kit3d/runner/out/mouth.json` and the absolute `scratch` = `C:/tmp/<reference>-scratch-full`. With the flag the spec's scratch is still used, so the windows land in `C:/tmp/<reference>-scratch-full/<reel id>/`. (The chapter specs use `C:/tmp/<reference>-scratch-ch1` ... `-ch5`, the skeleton `C:/tmp/<reference>-full-scratch`.) To retire the flag, a spec must drop `scratch` (use `--scratch` or `REEL_SCRATCH`) and keep its mouth schedule inside its own folder; that is the owner's decision and was not done at the time of writing.

## Scene module contract (what a chapter author writes)

```js
import { el, mark, pop, lerp } from 'engine/util.js';
import { windowCard, label, stamp, chip, cursor, scanBar } from 'engine/props.js';   // shared prop library; 3D: 'engine/digits.js', 'engine/bars.js', 'engine/kit3d.js'
export default {
  id: 'myScene', theme: 'paper',                       // theme is advisory: the beat's theme in the spec wins
  async build(stage, ctx) {                            // stage = 1080x1920 div; ctx = { beat, params, ev (timeline events), dur, a, b, plan, presenter, fps }
    /* create DOM (absolute px in frame coordinates) / WebGL inserts via createInsert; mark(el, name, 'text'|'solid'|'card'|'free') to register boxes for the gate */
    return { update(t, f) { /* t = seconds since the beat started, f = { t: absolute, dur, u, a, b, ev } - PURE: set every style from t, nothing else */ },
             report: () => [] /* optional extra boxes */, layers: 5 /* optional */, dispose() { /* optional */ } };
  },
};
```

Hard rules: every pixel is a function of `t` (no `Date`, `Math.random`, `performance.now`, timers, CSS `animation` / `transition` - `test/purity.test.mjs`
fails otherwise); seeking in any order gives the same frame; hero band is y 330-1200 (headline above, tracker/presenter below); text >= 22 px; one
animated detail per second at least (the gate measures it). Style a prop with `translate` / `rotate` only through the engine (the floor owns them);
use `transform` freely. Finished reels keep their scenes next to their spec; a scene written for stills (absolute time inside update) can be wrapped with a 3-line adapter that passes `f.t`.

Transitions: `cut` (default), `wipe` (new beat revealed left to right), `crossfade`; the outgoing beat keeps updating for `dur` seconds.
Fonts: only the bundled Inter, Instrument Serif Italic and Roboto Mono (served from the app's font folder, never downloaded).

## Isolation

The scene code of a spec is trusted no further than a web page.
- **Chrome runs with its sandbox ON.** v1.1 passed `--no-sandbox`; that flag is gone. If Chrome will not start on some machine, `REEL_CHROME_NO_SANDBOX=1` puts it back with a WARNING line and the RESULT warning `chrome_no_sandbox`. That variable also changes the flag list the GPU verdict is keyed on, so run `gpu-test.mjs` again with it set. A failed launch is `browser_launch_failed` and names the variable.
- **Throw-away profile:** each session uses `<STATE_DIR>/profiles/<pid>-<ms>`, deleted at the end; folders of dead processes are swept at the start of the next session.
- **Network flags** (every session): `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1` (no host name except 127.0.0.1 resolves), `--proxy-server=http://127.0.0.1:9` (a DEAD proxy: nothing listens on port 9, so every request Chrome sends through its network stack fails), plus one flag added at launch once the server's port is known, `--proxy-bypass-list=<-loopback>;127.0.0.1:<enginePort>` (only the engine's own server is let through; this flag is not part of the hashed flag list), `--force-webrtc-ip-handling-policy=disable_non_proxied_udp`, `--webrtc-ip-handling-policy=disable_non_proxied_udp`, `--disable-background-networking`, `--disable-component-update`, `--disable-sync`, `--disable-default-apps`, `--no-first-run`, `--no-default-browser-check`, `--disable-features=Translate,MediaRouter,OptimizationHints`; plus `--hide-scrollbars`, `--force-color-profile=srgb`, `--ignore-gpu-blocklist`, and per GPU `--enable-unsafe-swiftshader` or `--use-gl=angle --use-angle=d3d11 --enable-gpu-rasterization`.
- **The local server** (`lib/server.mjs`, 127.0.0.1, random port) answers GET and HEAD only (405 otherwise); the `Host` header must be `127.0.0.1:<port>` (421); the URL is percent-decoded once (a bad escape or NUL is 400, any backslash is 403); every served file must be inside its root by path AND by real path (junctions: 403), checked at every request; a handler error is 500, never a crash. Every response carries `X-Content-Type-Options: nosniff` and this `Content-Security-Policy`: `default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data: blob:; media-src 'self' data: blob:; worker-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`. `'self'` is this server's own address and port, so `fetch`, WebSocket, images, beacons and EventSource to anything else, including the app's API on another port, are refused. `'unsafe-inline'` stays because the engine page needs an inline import map and `style=` attributes.
- **`page_network_blocked`:** a console message about the Content-Security-Policy, a popup (a new page opened by the engine page, `window.open`) or a navigation of the engine page (`location`, `<meta http-equiv=refresh>`) fails the session at once, the render ends with this code, and `urls` lists what the scene tried to reach. The popup guard needs an opener, so the runner's own `about:blank` helper page is not counted. Reaching a network is never deterministic, so the render fails instead of silently missing pixels. A scene must never try.
- **Channels the CSP does not govern, closed by the dead proxy (round 2):** top-level navigation, `window.open`, `<meta http-equiv=refresh>`, `<link rel=preconnect|prefetch>` and WebRTC (TURN) over TCP, which could reach any port of 127.0.0.1 because the host rule excludes it. Evidence (`AI-PopUp-review/R3-P0-GATE-AFTER2/README.md`, `netblock/`): before the fix the decoy servers got hits (TURN over TCP 1, `window.open` 2, `location` 2, meta refresh 2, all on loopback; preconnect / dns-prefetch 0); after it every decoy gets 0 hits, on loopback AND on a LAN address (the host rule `MAP *` already caught IP literals). `browser.netblock` is 10/10, with a positive control on the demo fixture (zero CSP messages) and a UDP / WebRTC positive control (the scene's attempts ran and ICE gathering began), and the decoys test themselves. Popups and navigation are also reported (`page_network_blocked`); preconnect and TURN traffic is only stopped, not reported (code-read: the guard watches popups and navigation only).

## GPU verdict

`--gpu auto` (the default) uses the verdict stored for THIS machine; d3d11 is about 3x faster than SwiftShader (the 81 s reel: about 13 min against about 36 min).
- **Where:** `<SHARED_DIR>/reel-engine-gpu.json` (`REEL_GPU_VERDICT_FILE` overrides): a map from an identity hash to `{ identity, summary, rule, renderer, chromeVersion, driverVersion, at }`, one entry per machine, so the entries of other machines stay and a runner swap keeps them. The choice is always re-derived from `summary`; a stored `choice` is never read.
- **Identity** = host name + CPU model + Chrome executable path (lower-cased, forward slashes) + a hash of the full flag list (so `REEL_CHROME_NO_SANDBOX` changes it). After a launch the Chrome version, the WebGL renderer string and the GPU driver version are compared too. The driver version is read through CDP `SystemInfo.getInfo` (`31.0.101.2140` on this machine); the renderer string of this Chrome carries none.
- **Rule** (`gpu-test`): d3d11 is chosen when the MEAN share of pixels that differ by more than 8/255 between SwiftShader and d3d11 is < 1.0 % and the WORST frame is < 3.0 %; otherwise SwiftShader. A valid verdict that says SwiftShader is still a verified verdict.
- **"Unverified" means there is no matching verdict. It does NOT mean d3d11 is bad.** Then `auto` renders on SwiftShader (the slow path, about 3x slower), prints `WARNING: rendering on the slow CPU path (SwiftShader, about 3x slower): <why>; run node gpu-test.mjs <spec>`, sets RESULT `gpu.slowPath: true`, `gpu.verified: false` and the warning `gpu_unverified`. `gpu.reason` is one of `explicit` (`--gpu` was given), `verdict`, `no-verdict`, `legacy` (only the old `out/gpu-choice.json` exists; it has no identity and is still read, never written), `unreadable` (the verdict file is damaged), `d3d11-failed`, or `mismatch:<fields>` (host, cpuModel, chromePath, flagsHash, chromeVersion, driverVersion).
- **Renderer check after launch:** if d3d11 was chosen but the renderer string, the Chrome version or the GPU driver version differs from the verdict (a driver version that is stored but can no longer be read counts as a difference), or Chrome fell back to software, Chrome is closed and relaunched on SwiftShader with the warning `gpu_renderer_mismatch`. An explicit `--gpu d3d11` that falls back to software only warns (`gpu_fallback`).
- **`gpu-test <spec>`** writes the verdict (and `out/gpu-test.json`). If the d3d11 run fails (Chrome did not start, or it fell back to software) the entry is stored as a failure (`d3d11Failed`, `d3d11Error`): later renders use SwiftShader, say `d3d11 failed the last gpu-test: <reason>`, and the fix is to run `gpu-test` again. **`gpu-test --check`** takes the lock for about 10 s (UNVERIFIED by the doc writer): exit 0 = the verdict matches (or is a valid SwiftShader verdict), exit 1 + `gpu_unverified` = it does not.
- **Driver updates are noticed (round 2).** `gpu-test --check` and every render compare the driver version; a mismatch is `mismatch:driverVersion` (slow path plus the loud line). A verdict made before round 2 has no driver version and is not compared on that field, so run `gpu-test.mjs <spec>` once to record it. Evidence: 4 unit tests with a fake browser, and a real `--check` in `browser.gpucheck` against a verdict with driver `0.0.0.1` (exit 1, `mismatch:driverVersion`). Round 2 also added `--proxy-server` to the flag list, so the flag hash changed and every verdict made before it stopped matching; the verdict of this machine was re-made (`gpu-test-check-final.txt`: `--check` exit 0, and the `make --dry-run` plan line says `gpu d3d11 (verified for this machine)`). **After the swap run `gpu-test.mjs` once** (`--check` first; the full run if it says unverified). Whether the verdict survives the folder rename was not tested.
- **Known behaviour: d3d11 is not byte-deterministic.** SwiftShader, the reference path, is byte-identical to v1.1 (second pixel gate: 240 of 240 frames in both windows, `regress` floor-on max 0; `AI-PopUp-review/R3-P0-GATE-AFTER2/README.md`, `gate2/`). On d3d11 a window can differ from an earlier render of the same content by a handful of frames at noise level. Measured here, never on a fully idle CPU: v1.1 alone varied by at most 2 frames (0.012 % of pixels over 8/255; `timing-ab/ab-results-4runs.txt`, `d3d11-noise/loadspread-results.txt`, `loadspread2-results.txt`); on a quiet CPU (26-39 % busy) runner-next varied by 1 frame in 2 of 2 runs (frames 37 and 156, size not measured) while v1.1 was identical (`d3d11-noise/idle-confirm-results.txt`); other runs of runner-next differed in up to 14 frames (worst 0.85 % of pixels over 8/255, min PSNR 47.98 dB) and, in artificial-load tests, up to 165 frames at 0.85 % or less (`d3d11-noise/bisect-results.txt`, `loadspread2-results.txt`). A copy of runner-next with v1.1's server and one without the round-2 code also wobbled, so the cause is NOT isolated. All of it is below the intended d3d11 versus SwiftShader difference (0.715 % mean, 1.433 % worst in the `gpu-test` summary). Consequences: compare renders for equality (gates, regression checks) on SwiftShader (`--gpu swiftshader`), never on d3d11, and do not read a few differing d3d11 frames as a bug. d3d11 timing, small sample and not idle: the frame loop is about 8 % slower than v1.1 (4.0 against 4.36 frames/s, wall 62 against 58 s); on a busy CPU the frame loops were equal (119.65 against 119.75 s) and the earlier +27 % was machine load (`timing-ab/`).
- **Moving to another laptop:** the verdict is per machine; a copied file is harmless (no match = slow path until `gpu-test` has run there).

## Crash safety and caches

- **Window commit** (`lib/windows.mjs`): the encoder writes `wNN-<key>.part.mp4`; the gate reads that file; then fsync -> byte size + sha256 -> any older manifest removed -> rename to `wNN-<key>.mp4` (`renameRetry`) -> manifest `wNN-<key>.json` written LAST (temp file, fsync, rename) with `key, bytes, sha256, engine: "v1.2-p0", frames, gpu, chromeVersion, timing {seek, shot, write} (ms), gate, ...`. A kill at any moment leaves either no manifest or a manifest that matches a whole file.
- **A window counts only when** its manifest parses, its key matches, the mp4 has exactly `bytes` and its sha256 equals `sha256` (hashed once per process per file). Anything else is reported "to render" and the next render repairs it by itself. A v1.1 manifest without `bytes` is accepted when ffprobe's frame count is right, and is then backfilled; a failed-gate window is renamed `wNN-<key>.failed.mp4`.
- **Outputs** (`assemble`, `mux`) are written as `<out>.part.mp4`, fsynced, then renamed. Mux prints `mux output: bytes=<n> sha256=<hash>`, which make copies into RESULT `outputs`.
- **`renameRetry`** retries `EPERM`, `EACCES` and `EBUSY` up to 10 times (100 ms, doubling to 1.6 s: about 9.5 s in all); anything else fails at once; when the tries run out the error is `file_locked` (retryable).
- **Window keys** (`lib/segkey.mjs`) hash CONTENT only: the beats a window shows, the pose / blink / counter / mouth state in force, the shared sections, the engine page code, the presenter rig and its patch, the pose pictures, the vendor three build, the fonts, the import closure of the scenes it shows, the encoder settings, the Chrome version, the puppeteer-core version and the inputs of the asset cache. File times and absolute paths never reach a key, so `touch`, a copy of the folder and a restored backup keep every window. A real edit of a shared input (engine page, rig, poses, a Chrome or puppeteer-core update) changes every key. **The formula changed twice during v1.2-p0 (content instead of name+size+mtime, then Chrome / puppeteer versions + asset inputs; round 2 did not change it again: recomputed keys for the reference reel with `--reel-id <reference>` are w00 `95ac8173fe33`, w02 `62f9b54c2859`, the same as in the second pixel gate): every window cached by v1.1 or by an early runner-next renders once under the new keys. Old scratch folders (for example `<reference>-97439e`) stay on disk; delete them by hand once you are sure.**
- **Asset cache** (`<STATE_DIR>/cache`, about 10 MB): built into `<cache>.tmp-<pid>`, every file fsynced, `stamp.json` written last, then swapped in by rename. `stamp.json` holds the sha1 of the pose pictures, `tools/clean-poses.py`, `tools/make-typeface.py` and the Inter ExtraBold font. It is rebuilt when the stamp differs or is missing, never because of a file time; a failed build leaves the old cache untouched; `<cache>.tmp-<pid>` / `.old-<pid>` folders of dead processes are removed at the next build. The v1.1 cache `C:/tmp/reel-engine-cache` is not used and not deleted.
- **Mouth schedule** (`lib/mouthfile.mjs`): Rhubarb re-runs only when (1) there is no readable mouth file, (2) it is the closed-mouth placeholder of `new-reel` and the voice now exists, or (3) the voice CONTENT changed (the file's `voSha` differs from the sha256 of the voice). File times decide nothing. The cues of a voice live in `out/rhubarb-cues-<first 12 hex of the voice sha256>.json`, never shared between voices (the old `out/rhubarb-cues.json` is not read). A rebuild inside `render` happens only while the render lock is held. A LEGACY mouth file (v1.1, no `voSha`, like the live `out/mouth.json`) is accepted as current and never rewritten: the sha256 of the voice and of the file are recorded in `<STATE_DIR>/mouth-src/<sha1 of the path>.json` and one `WARN legacy mouth schedule without voSha accepted ...` line is printed. A legacy file is adopted again after the state folder changes (see "Configuration"); a voice edit made between two adoptions would then be accepted silently, so after any voice edit run `node mouth-schedule.mjs <spec> --rerun`. `render --dry-run` builds nothing.

## Files

- `page/` the browser side: `engine.js` scheduler (`window.__seek(t)` async, `window.__report()`), `motion.js` floor, `overlay.js` strip + headline,
  `tracker.js`, `presenter.js` + `presenter-plan.js`, `props.js` / `util.js` / `kit3d.js` / `digits.js` / `bars.js` shared library, `placeholder.js`, `engine.css`.
- `lib/` node side: `result.mjs` (RESULT line, `CODES`, `EngineError`) `paths.mjs` `settings.mjs` `spec.mjs` `specpaths.mjs` `lint.mjs` `lint-v11.mjs` `probe.mjs` `mouth.mjs` `mouthfile.mjs` `gate.mjs` `series.mjs` `segkey.mjs` `importgraph.mjs` `windows.mjs` `assemble.mjs` `range.mjs` `preview.mjs` `assets.mjs` `fsx.mjs` (atomic writes, sha256, `renameRetry`, test hooks) `queue.mjs` `lock.mjs` `session.mjs` `gpu.mjs` (verdict + identity) `browserflags.mjs` `server.mjs` `ff.mjs` `img.mjs` `scaffold.mjs` `reviewflags.mjs` `rigpatch.mjs`.
- `templates/` `scene.js` (the scene a new reel starts from) and `chapter-brief.md`. Docs: `AUTHORING.md` (what good looks like, the lint rule ids, how an agent reads RESULT), `RUNBOOK-4h.md` (a reel in about 4 h, the retry loop, moving laptops), `BAR.md` (the numbers), `CHANGELOG-v1.2-p0.md`.
- `tools/` python helpers (pose cleanup + bbox, unioned typeface). Cache of cleaned assets: `<STATE_DIR>/cache` (about 10 MB, see "Crash safety and caches").
- `out/` `mouth.json` and `rhubarb-cues-<voSha12>.json` (the default mouth schedule and cues), `gpu-test.json` (last gpu-test report), `gpu-choice.json` (the legacy verdict, read only).
- `doctor.mjs` `lock-status.mjs` `gpu-test.mjs` the machine tools. `.p0-*.txt` are sha256 lists written while the p0 build was made (`.p0-baseline.txt` = the v1.1 copy); the engine does not read them.
- `test/` node:test suites + a self-contained demo fixture (own timeline, own scenes, no project words).

## Tests

- No browser, no lock: `node run-tests.mjs --no-browser`. Snapshots (from the reviews and the integrator, not re-run by the doc writer): 326 tests / 325 pass / 1 skip in 47.5 s after the p0 build; 396 tests after fix round 1; final round-2 run 402 tests / 400 pass / 1 skip / 1 fail in 54 s, the fail being the "no project words" test that the first version of these docs tripped (fixed afterwards; `words.test.mjs` alone is green).
- Browser tests (they start Chrome and take the render lock): `test/browser.test.mjs`, `browser.chipat`, `browser.probe`, `browser.netblock`, `browser.gpucheck`, `browser.gate`. Round-2 results, one file at a time with the lock free before and after: chipat 1/1, probe 1/1, browser.test 4/4, netblock 10/10, gpucheck 1/1, gate 1/1 (`R3-P0-GATE-AFTER2/suites/browser-files-seconds.txt`). Run them ONE AT A TIME, for example `node --test test/browser.netblock.test.mjs`, with `node lock-status.mjs` free before and after, and never while a render is running. `node run-tests.mjs` without the flag runs everything.
- **Flake rule:** the v1.1 `queue.test.mjs` ('three waiters get the lock in arrival order') polls every 60 ms and can fail when the machine is busy. If a test fails, run that file alone (`node --test test/queue.test.mjs`); if it passes alone, count it as a flake. Any other failure is real.
- New in v1.2-p0: `result`, `lockid`, `gpuid`, `paths`, `specpaths`, `server`, `reelid`, `crash`, `contentkey`, `mouthrule`, `freeze` (the frozen function names in `test/freeze-names.txt`), `fix1-spec`, `fix1-locks`, `fix1-mouth-keys`, `fix1-tools`, `browser.netblock`, `browser.gpucheck`, `browser.gate` (a real `--gate on` render must pass; a failing fixture, `test/fixtures/gatefail.spec.json`, must end `gate_failed` exit 5), and `test/helpers/tmpdir.mjs` (`makeTmp(t, prefix)`: every test that needs a temp folder uses it so nothing is left in `%TEMP%`; older test runs left about 1100 folders / 75 MB behind, safe to delete).
- New in Slice 1A (B1): `range` (the range contract), `preview` (run folder, audio choice, mux, CLI refusals before anything starts) and `browser.preview` (the exact
  preview end to end on `test/fixtures/range.spec.json`: 3 s, two mapped scenes, one beep per scene at 0.9 s and 2.2 s generated by `test/helpers/range-fixture.mjs`;
  about 1 min, SwiftShader, takes the render lock). `assemble` gained the `--exact` clock check.
- `REEL_TEST=1` is for tests only (it makes `REEL_TEST_BOOT_MS` and `REEL_TEST_CRASH_AT` count). Do not set it for a real render.
- Pixel gates: the p0 build passed (`AI-PopUp-review/R3-P0-GATE-AFTER/README.md`). The second gate (`AI-PopUp-review/R3-P0-GATE-AFTER2/README.md`, after fix round 1 and the network / driver changes) passed on SwiftShader (both windows byte-identical, `regress` max 0, mouth sha unchanged, 0 CSP messages, manifest sha = file sha) and is a strict FAIL only on d3d11 (see "Known behaviour: d3d11 is not byte-deterministic"). The `--gate on` path was run end to end: a real window ended `GATE OK` with a full manifest (gate result, bytes, sha256, `engine v1.2-p0`, `chromeVersion`, timing); the failing fixture ended `gate_failed`, exit 5, the window became `.failed.mp4` with no manifest, was not cached on the next run, and rendered with `--gate off` (`gate-on/`). No idle speed comparison was possible (the CPU was never idle).

## Swap, laptop move, rollback

- **Swap** (`runner-next` becomes `runner`): only with no render running and `node lock-status.mjs` free. Rename `runner` -> `runner-v1.1`, then `runner-next` -> `runner` (Windows refuses a rename while a file inside is open). Afterwards run `node run-tests.mjs --no-browser`, one browser test, `node doctor.mjs` and `node lock-status.mjs`.
- **What the first day after the swap looks like:** the folder name changed, so the asset cache rebuilds once and one more legacy-mouth WARN appears ("Configuration"); every window of every reel renders once (about 78 s per d3d11 window, so the 11 windows of the reference reel are ESTIMATED at 12-15 min, and 35-40 min if the GPU verdict is missing); `--reel-id <reference>` puts the windows in `<scratch>/<reference>`, not `<reference>-97439e`; the reference reel refuses to run without `--allow-outside-paths` (exit 1, or 2 under make) and prints two WARNING lines each run.
- **Another laptop:** copy the whole `AI-PopUp-work` folder (the defaults derive from it) plus `ai-social-manager/assets/fonts` next to it, or set every path in `local.settings.json`; install Node, ffmpeg + ffprobe on PATH, puppeteer-core 25.16.x (`npx`), the hyperframes Chrome (chrome-headless-shell) and recreate the Python venv (a copied venv usually does not move; UNVERIFIED). Then "Start here": `doctor.mjs`, `lock-status.mjs`, `gpu-test.mjs <spec>`. Windows may be copied only together with the same Chrome and puppeteer-core versions (they are part of the keys); otherwise expect one full render.
- **Rollback:** with no render running and the lock free, rename `runner` -> `runner-p0-failed`, then `runner-v1.1` -> `runner`. v1.1 keeps its own cache (`C:/tmp/reel-engine-cache`) and its own `out/gpu-choice.json`, both untouched; v1.2-p0 state is per folder name (`STATE_DIR`) and the GPU verdict and windows sit in `SHARED_DIR` / the scratch base, which v1.1 ignores.

## Shot profile in one paragraph (21 Dec 2026)
The app's one-beat 3D b-roll (hero3d / repair3d / compare3d / gauge3d / model3d) is a **shot**: `lib/shot-profile.mjs` recognises it by structure and `render.mjs` / `lint-spec.mjs` print `profile: shot`. It gets its own lint (`lib/lint-shot.mjs`: SHOT-SIZE, SHOT-FPS, SHOT-DUR, SHOT-THEME, SHOT-SCENE, SHOT-PARAMS, SHOT-SEAT, SHOT-CONTACT, SHOT-OBJECT, SHOT-STOP) and a lighter gate (`bar-shot.mjs`, see BAR.md "Shot profile"), the page hides the presenter, headline, tracker and strip (`hide` option of `withSession`), and the page gets an empty chapter and headline from `pageSpec` (`page/` and `bar.mjs` are untouched, so no reel's cached window key or `barHash()` moves). A shot has no narration voice: it gets a closed-mouth placeholder in its own file, `mouth-shot.json` beside the default mouth file, instead of running Rhubarb on nothing (`lib/mouthfile.mjs`, `mouthPath` in `lib/spec.mjs`); a reel with no voice still fails with a clear message. Tests: `test/shot-guard.test.mjs` (a reel is never taken for a shot), `shot-profile.test.mjs`, `shot-gate.test.mjs`, and the heavy `browser.shot.test.mjs` (alone, one browser).
