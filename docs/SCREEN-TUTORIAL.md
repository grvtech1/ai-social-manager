# Screen tutorial mode (Bundle 2, wave C)

A screen recording he uploads (or records on the laptop in the app) becomes tutorial-ready by itself:

1. **Private details are blurred.** Windows OCR reads sampled frames on this PC. Emails, phone numbers, OTPs, cards,
   Aadhaar/PAN, UPI IDs, bank numbers, API keys and tokens, secret links, chat-history lists and his own
   "always blur" words are hidden for as long as they are on screen.
   - The blur is frosted: the frame is shrunk 40× and blown back up, then softened, and it is shown only inside each
     box through a feathered mask (`blurGraph`). No letter survives.
   - delogo was tried first. It smeared long streaks across big boxes on real footage.
2. **Loading and waiting are sped through.** Still or spinner-only stretches play fast. The action stays at 1×.
3. **A phone filming the laptop is steadied** (vidstab, two passes). A clean screen capture is never touched.
4. **The zoom follows his mouse** on laptop recordings made in the app. The cursor position and clicks come from the
   PC while recording. Other recordings keep the change-based zoom (`src/media/autozoom.js`).

All of it runs on this PC. No frame, OCR text or private word leaves it. The cloud render gets the already-blurred file.

## Guardrails (each has a test)

- **Measurements never approve.** `privacy.media` stays a FAIL until HE presses "I checked it". Nothing here ticks
  it, mutes it or changes Human-only. A failed or missing scan is a warning that asks for his eyes, never a pass.
- **Raw OCR text is never stored, logged or sent anywhere.** It is used in memory to find items and then dropped.
  Only masked labels are stored (e.g. `g•••@gmail.com`, `+91 9•••••••10`, `sk-•••`, `chat list`), plus boxes and
  times.
- **His "always blur" words stay local.** They are never written to logs, job payloads, AI prompts, cloud bundles or
  `cloudSettings()`. The cloud bundle ships the clean (already blurred) file and no item labels.
- **His original file is never modified.** Derivatives are new files: `uploads/<assetId>.clean-<8 hex>.mp4`. The
  previous clean file is deleted only after the new one is written. Deleting the asset deletes its derivatives.
- **One heavy job at a time.** Analysis runs in the single job worker or inline in a render. It heartbeats between
  steps, honours the job's AbortSignal and caps OCR at the first 15 min (status `partial` beyond).
- **Laptop only:** scanning, blur choices and the screen recorder are phone-blocked (`src/web/phone.js`).

## Data: `assets.meta_json.screen` (one object, merged into the asset's existing meta)

```json
{
  "v": 1,
  "sha": "<the asset's sha256 when analysed>",
  "at": "2026-10-23T18:00:00.000Z",
  "video": { "w": 1080, "h": 2160, "duration": 12.37, "fps": 30 },
  "activity": [[0, 2.5, "active"], [2.5, 6.25, "idle"], [6.25, 7.5, "busy"], [7.5, 12.37, "active"]],
  "camera": { "score": 0.03, "stabilized": false },
  "privacy": {
    "status": "ok",
    "frames": 18,
    "items": [{ "id": "p1", "kind": "email", "label": "g•••@gmail.com", "t0": 1.25, "t1": 4.5, "keep": false }],
    "blurs": [{ "x": 40, "y": 610, "w": 520, "h": 64, "t0": 1.25, "t1": 4.5, "item": "p1" }]
  },
  "keep": [{ "kind": "email", "label": "support@•••" }],
  "stab": { "file": "<abs path: uploads/<assetId>.stab-<8 hex>.mp4>", "sha": "…" },
  "clean": { "file": "<abs path under paths.uploads>", "sha": "<sha256 of the clean file>", "blurred": 1, "stabilized": false, "normalized": false },
  "cursor": { "w": 1920, "h": 1080, "path": [[0.1, 0.52, 0.31]], "clicks": [[2.4, 0.61, 0.28]] }
}
```

- Times are **seconds from the start of the file** (the analysed file: the stabilised one when `camera.stabilized`).
  They are rounded to 0.01 s.
- Boxes are in that video's **pixels**. `activity` segments cover the analysed part without gaps.
- `privacy.status`: `ok` | `partial` (over 15 min) | `no_ocr` (Windows OCR missing) | `failed` (error, message in
  the job log) | `off` (Setup switch off: still scanned and listed, but nothing is blurred).
  - Reading nothing is never `ok`. `frames` is the number of frames really read.
- `stab` is the steadied copy of a filmed screen. Boxes are found on it, and every blur and reblur is drawn on it.
  With nothing to blur, it is itself the clean copy. It stays on this PC (the cloud bundle drops the key).
- `keep` holds his "not private" choices by `kind` + `label`. They survive a re-scan, and a kept item is never blurred.
- `clean` is `null` when nothing needed changing. The render then uses the original.
- `cursor` is written at upload by the in-app recorder (normalised 0–1, seconds from recording start). Analysis keeps
  it untouched. Absent for other recordings.
- A stale analysis (`v` or `sha` differ) is ignored and redone.

## Settings: `production.screenTutorial`

```json
{ "privacyBlur": true, "alwaysBlur": [], "idleSpeedUp": true, "idleMaxSpeed": 6, "stabilize": "auto", "followCursor": true }
```

- `alwaysBlur`: at most 20 entries, each 2–60 characters (trimmed).
- `idleMaxSpeed`: 2–8.
- `stabilize`: `auto` | `off`.
- `cloudSettings()` replaces `alwaysBlur` with `[]`.

## Modules, owners and contracts

| Part | Files (owner) | Exports |
|---|---|---|
| A. OCR + privacy | `src/media/screen-ocr.js`, `src/media/screen-privacy.js`, tests | see A |
| B. Activity, time map, steadying | `src/media/screen-activity.js`, `src/media/screen-stabilize.js`, tests | see B |
| C. Cursor + recorder | `src/media/cursor-track.js`, `src/web/api-screen-record.js`, `public/js/views/screen-recorder.js`, `src/web/api-content.js` (upload changes only), tests | see C |
| D. Analysis job, API, settings, bundle, QC | `src/media/screen-analyze.js`, `src/web/api-screen.js`, `src/qc/screen.js`, `src/core/settings.js`, `config/default-settings.json`, `src/cloud/bundle.js`, one line in `src/qc/checks.js` or `src/qc/run.js`, tests | see D |
| E. UI | `public/js/views/screen-panel.js`, Studio views (`studio*.js`), `public/js/views/setup.js`, CSS, tests | see E |
| Integration (lead) | `src/media/render.js`, `src/jobs/handlers.js`, `src/server.js`, `src/web/phone.js`, asset delete route, upload enqueue, docs | — |

### A. `src/media/screen-ocr.js`

- `ocrAvailable(): Promise<boolean>`: whether an en-US Windows OCR engine can be created. Cached per process. False
  off Windows.
- `ocrFrames(files, { signal } = {}): Promise<Array<{ file, w, h, lines: [{ text, words: [{ t, x, y, w, h }] }] }>>`
  - One PowerShell process per chunk of at most 40 files. The script is fixed text, and the file list goes in as
    `runPowerShell(..., { input })` JSON (see `src/core/powershell.js`).
  - UTF-8 output. Word boxes are in the PNG's pixels.
  - Throws `AppError('ocr_unavailable'|'ocr_failed')`.
- Proven on 23 Oct 2026 (this laptop, Windows OCR en-US): ~0.6 s per 1080×1920 frame, ~1.5 s process start. The
  spike script is `ocr-spike.mjs` (WinRT `AsTask` + `IAsyncOperation\`1` reflection pattern).

### A. `src/media/screen-privacy.js` (pure)

- `findPrivate(page, { phrases = [] } = {}) → [{ kind, label, box: { x, y, w, h } }]` for one OCR'd frame. Kinds:
  - `email`, `upi`, `phone` (Indian 10-digit with +91/0 and any separators; international `+cc` 8–13 digits)
  - `otp`: a 4–8 digit number on a line with otp|code|verification|pin|passcode, or on the next line
  - `card`: 13–19 digits, grouped 4-4-4-4, or Luhn-valid
  - `aadhaar`, `pan`, `bank`: 9–18 digits near a/c|account|acct, plus IFSC
  - `secret`: sk-, sk_live_, rk_, ghp_, gho_, github_pat_, xox[abp]-, AKIA, AIza, ya29., eyJ…JWT, cs_live_/cs_test_,
    and generic ≥ 24-char mixed letter+digit tokens
  - `link`: a URL with token|key|secret|session|sig|auth|code|password|otp params, or a ≥ 24-char random path part
  - `phrase`: his words, case-insensitive, tolerant to OCR slips (edit distance ≤ max(1, ⌊len/8⌋))
  - `chat_list`: a column under a Recents|Chats|History|Today|Yesterday|Previous 7/30 Days header, blurred whole

  Matches are OCR-tolerant: O↔0, l/I↔1 inside digit runs, and spaces or dashes inside numbers. Each match maps to the
  union box of its words.
- `maskLabel(kind, text) → string`: never more than 2 real characters at each end, never the full value.
- `privacyTracks(samples, { step, duration, phrases }) → items`, where `samples = [{ t, page|null }]`. `page: null`
  means "unchanged since the previous sample". It returns
  `items = [{ id, kind, label, t0, t1, keys: [{ t, box }] }]`.
  - The same item is followed across frames by kind + a hash of its normalised value (kept in memory only) + box
    proximity.
  - Its time window runs from one `step` before its first detection to one `step` after its last (+0.15 s), clamped
    to [0, duration].
- `blurWindows(items, { w, h, step, keep = [] }) → [{ x, y, w, h, t0, t1, item }]`
  - Padding: 0.35×box height up and down, 0.15×height + 6 px at the sides. Minimum 12×12.
  - The box is clamped to 1 px inside the frame.
  - While an item moves between two detections (a scroll), the window between them covers the union of both boxes
    (the swept area).
  - Kept items (`keep` by kind + label) are skipped.
- `blurGraph(windows, { w, h }) → string`: the filter graph from `[0:v]` to `[v]`, or `''`.
  - It blurs a soft copy (40× down and up, boxblur 6) through a mask: drawbox per window with `enable`, made 0/255
    with a lut (drawbox paints grey in TV levels), feathered 6 px outside the box.
  - Proven in test/screen-blur.test.js: no detail inside the box; nothing changed outside it or outside its time.
- A chat list is a known header line (Recents, Chats, History, Today, Yesterday, Previous 7/30 Days) plus at least 2
  left-aligned lines close under it. The box covers those lines only. Lines under 3 characters are OCR noise.
- A UPI ID counts only with a real UPI app's handle, or with a phone number before the @. OCR noise like
  "answers@Qbre" is not a UPI ID.

### Frames read (lead, `src/media/screen-frames.js`)

- `scanPages(file, { w, h, seconds, dir, ocr, signal, heartbeat }) → { samples: [{ t, page|null }], read }`
  - One frame every `STEP` (0.5 s), a minute at a time: JPEG frames for OCR plus a 160-px grey copy for change.
  - A frame is read only when it changed (≥ 0.4% of pixels by 24+ levels) since the last frame read, and every 3 s
    anyway.
  - Frames with a long side under 2000 px are read at 1.5×, and the boxes are put back in video pixels.
  - Each minute's frames are deleted as soon as they are read.

### B. `src/media/screen-activity.js`

- `activityOf(file, { start = 0, seconds, signal }) → { fps: 4, samples: [{ t, frac, box }] }`
  - One ffmpeg pass: 4 fps, 160 px wide, gray, `tblend=difference`, like `autozoom.js changeBoxes`.
  - `frac` is the share of pixels that changed by 24 or more. `box` is the changed area (0–1) or null.
- `activitySegments(samples, { duration }) → [[a, b, 'idle'|'busy'|'active']]`
  - `idle`: frac < 0.0015.
  - `busy`: a small change (box area < 0.03) staying in place (centre moves < 0.03), i.e. a spinner or a progress bar.
  - `active`: everything else.
  - Runs under 0.5 s merge into a neighbour (active wins). The segments are contiguous and cover [0, duration].
- `timeMapFor(segments, { clipStart, available, duration, idleMax = 6, activeMax = 2 }) → map | null`
  - Returns null when `available <= duration` (nothing to compress) or no idle/busy run is at least 1.2 s.
  - Otherwise, each idle/busy run of 1.2 s or more keeps its first 0.35 s and last 0.15 s at 1×. Its middle plays at
    one common speed `s` (≤ `idleMax`), solved so the output is exactly `duration`.
  - If that is not enough, the active parts speed up together (≤ `activeMax`). If still too long, the rest is cut
    (`cut: true`).
  - `map = { segments: [{ a, b, s, o }], sourceSpan, cut, idleSaved, speedUp }`:
    - `a`, `b` are seconds from `clipStart`; `o` is the output start. The segments cover [0, sourceSpan] with no gaps.
    - The output sums to `duration` (±1 ms).
    - `idleSaved` = source seconds removed. `speedUp` = the active speed (1 when untouched).
- `setptsExpr(map) → string`: a nested `if(lt(T,b),o+(T-a)/s,…)` of input time `T` (seconds after `trim` +
  `setpts=PTS-STARTPTS`), used as `setpts='<expr>/TB'`.
- `toOutputTime(map, t)` and `toSourceTime(map, t)`: inverse pair, clamped, monotonic.

### B. `src/media/screen-stabilize.js`

- `cameraScore(file, { signal }) → { score, camera }`
  - `score` = median share of pixels with a tiny change (≥ 4 grey levels) between samples, skipping big-change
    samples.
  - A real screen capture is ~0 (static areas are identical). A camera filming a screen is high (sensor noise and
    shake). `camera = score ≥ threshold`, calibrated in the tests.
- `stabilizeFile(src, out, { signal, cwd }) → { out, frames }`
  - Two passes: `vidstabdetect=shakiness=6:accuracy=10` then `vidstabtransform=smoothing=20:optzoom=1:interpol=bicubic`
    plus a light unsharp.
  - x264 veryfast crf 16, yuv420p, no audio, faststart, the source's frame rate; 30 min per pass.
  - The .trf goes in `cwd` under a relative name (no Windows path escaping inside filter args).

### C. Cursor + laptop screen recorder

- `src/media/cursor-track.js`
  - `startCursorTrack({ maxMs = 600000 }) → { id, startedAt }`
    - One at a time. A second start stops the first.
    - It runs a fixed PowerShell script: `System.Windows.Forms` `Cursor.Position` + `Control.MouseButtons` every
      ~30 ms.
    - Each line `ms x y buttons` goes to a temp file. The path is passed in the child's env, and the file is
      auto-flushed. It writes the primary screen bounds first.
    - It never reads the keyboard (no GetAsyncKeyState: antivirus heuristics treat that as a keylogger). It ends
      itself at `maxMs`.
  - `stopCursorTrack(id) → { bounds: { w, h }, samples: [[ms, x, y, b]] } | null`: kills the process, reads and
    deletes the file.
  - `cursorEvents(track, { recStart, duration }) → { path: [[t, nx, ny]], clicks: [[t, nx, ny]] }` (pure)
    - The path is downsampled to 10 Hz. Positions are normalised to the primary screen (logical px ÷ bounds).
    - Samples off the primary screen are dropped.
    - Clicks are left-button rising edges, with a double-click merged.
  - `cursorBoxes(events, { lead = 0.45 }) → [{ t, x1, y1, x2, y2, focus: true, click: true }]` (pure)
    - A click gives a box around it, about 0.24×0.18 of the frame, at `t = click − lead`.
    - A dwell of 0.8 s or more, at least 0.25 from the last click, gives a box there.
    - This is the format `autozoom.zoomPlan` takes.
- `src/web/api-screen-record.js`: `POST /api/screen-record/start` → `{ trackId, startedAt }`;
  `POST /api/screen-record/stop {trackId}` → `{ samples }`. Laptop only.
- `src/web/api-content.js` (upload only):
  - A `screen_recording` may be `.webm`. A browser recording (.webm or .mp4) is remuxed to a plain mp4 (`-c:v copy -an
    -movflags +faststart`) so it has a duration.
  - With `track`, `rec_start` and `surface=monitor`, the track is stopped and `meta.screen.cursor` is merged in. The
    existing meta (markers…) is kept.
  - Without `surface=monitor`, or with a wrong aspect, no cursor data is saved.
- `public/js/views/screen-recorder.js`
  - `openScreenRecorder({ contentId, onUploaded })`
  - It calls `getDisplayMedia({ video: { displaySurface: 'monitor', frameRate: 30 }, audio: false })` first, then
    starts the track, then MediaRecorder. MP4 avc1 if supported, else webm VP9/VP8.
  - `recStart = Date.now()` at the recorder's `start` event.
  - Stop and "Stop sharing" both end the recording. Max 10 min.
  - It uploads with `kind=screen_recording&usage_rights=owned&content_id=…&track=…&rec_start=…&surface=…`.
  - It shows nothing on the phone. CSP: no inline styles.

### D. Analysis, job, API, settings, bundle, QC

- `src/media/screen-analyze.js`
  - `SCREEN_ANALYSIS_VERSION = 1`.
  - `screenMeta(asset) → meta.screen | null`: valid for the current `sha` and version, with the clean file present.
  - `screenSourcePath(asset) → string`: the clean file when valid, else `asset.path`.
  - `analyzeScreenRecording({ db, asset, settings, log, heartbeat, signal, deps })` saves and returns `meta.screen`.
    - `deps` defaults to the real A/B modules. Tests pass fakes.
    - Steps:
      1. probe
      2. `cameraScore` → `stabilizeFile` when `stabilize: 'auto'` and camera; kept as the `stab` copy
      3. `activityOf` → `activitySegments`
      4. `scanPages` (screen-frames.js): the frames read, on the steadied copy when there is one
      5. `privacyTracks` → `blurWindows` (minus `keep`; none when `privacyBlur` is off, but the items are still listed)
      6. A clean encode when there are blurs: `blurGraph`, x264 veryfast crf 16, `-an`, faststart, a new name with the
         sha prefix, then the old one deleted. Steadied with nothing to blur: the `stab` copy is the clean copy.
      7. Merge into meta_json and keep the other keys.
    - Heartbeat between steps and OCR chunks.
  - `ensureScreenAnalysis(args)`: returns the valid meta, or analyses now. On error it returns
    `{ privacy: { status: 'failed' } … }` without throwing, so a render goes on (QC warns).
  - `setItemKept({ db, asset, itemId, keep })`: updates `keep` and re-runs only steps 5–7 (fast).
  - `removeScreenDerivatives(asset)`: deletes the clean file(s).
- Job `screen.analyze { assetId, force }`: the lead registers it. After a rescan or keep change on an item in review,
  the lead's code queues a render.
- `src/web/api-screen.js`:
  - `GET /api/assets/:id/screen` → `{ state: 'none'|'queued'|'running'|'done', screen, cleanUrl }`. No absolute paths
    are returned.
  - `POST /api/assets/:id/screen/scan` queues `screen.analyze` (force).
  - `POST /api/assets/:id/screen/items/:itemId {keep}` validates the id against the stored items.
- Settings:
  - zod `production.screenTutorial` (above) and defaults in `config/default-settings.json`.
  - `src/cloud/bundle.js`: `cloudSettings` empties `alwaysBlur`. The screen recording ships `screenSourcePath(a)`.
    `metaForCloud` keeps `screen.v/sha/video/activity/camera/clean.sha/cursor`, and drops `privacy.items[].label`,
    `keep` and every absolute path.
- QC `src/qc/screen.js` → `screenScanCheck({ timings, assets })` → check `privacy.screen_scan` (Privacy), using
  `timings.screen` (written by the render):
  - No screen recordings → pass: "No screen recordings."
  - Any `not_scanned` | `failed` | `no_ocr` | `partial` → **warn**, with what to look for by eye.
  - Blur off with items → **warn**, listing the masked labels.
  - The render's `cleanSha` ≠ the asset's current one → **warn**: "the scan changed after this render: render again".
  - Otherwise pass: "N private details blurred (2 emails, 1 phone); M you marked not private. Still look for names,
    chats and notifications."
  - It never touches `privacy.media`.

### E. UI

- `public/js/views/screen-panel.js` → `screenPanel(asset)`. It shows:
  - the status line ("3 private details blurred · loading 4.2 s sped through · steadied")
  - the items: kind, masked label, time, and a laptop-only "Not private" / "Blur again" toggle
  - "See the blurred version", "Scan again", and cursor clicks when present
- It is placed where Studio lists a point's screen recording and in the privacy-pending list, next to "I checked it".
  E also adds the "Record laptop screen" button (C's `openScreenRecorder`) next to the screen-recording upload. That
  button is laptop only.
- Setup → Production → "Screen tutorial": the switches above and an "Always blur" box (one per line).

### Integration (lead, `render.js`)

- Before planning: `ensureScreenAnalysis` for each screen recording. Encodes, the cold open and the zoom read
  `screenSourcePath`.
- `planRecording` with `fit: 'speed'`: `timeMapFor(...)` when `idleSpeedUp`. `factor` stays the average
  (`sourceSpan / duration`) so `coldOpenFrom` is unchanged.
  - recordingNotes: "loading 4.2 s sped through (up to 6×)".
- `encodeScene`: `trim=start=clipStart:duration=sourceSpan,setpts=PTS-STARTPTS,setpts='<expr>/TB',fps` when a map
  exists.
- Zoom:
  - Change boxes and cursor boxes (when `followCursor` and `meta.screen.cursor`) are mapped with `toOutputTime`.
  - A change box within ±0.7 s of a click is dropped. Then `zoomPlan(..., { speed: 1 })`.
- `timings_json.screen = [{ assetId, name, status, items, blurred, kept, kinds, cleanSha, stabilized, idleSaved,
  cursor }]`.
- The fingerprint carries `screenTutorial` (version + switches + each recording's clean copy sha) only when a screen
  recording is used.
  - Only the scan's version and file are compared, not its settings hash. The cloud gets no always-blur words, so
    its hash differs. A changed word re-scans before the render.

## Security review fixes (24 Oct)

- **A line with anything private in it is blurred whole.** Every value on it is found: two emails, an email and a
  key, a word OCR split off with its punctuation.
- **A blur runs from the frame read before a detail was first seen to the frame read after it was last seen.**
  Typing changes too little to make a frame be read, so nobody knows when it appeared between two reads.
- **Each value has a `vk`:** a hash of the value salted with the recording's sha, never the value.
  - It keeps two values apart even when their masked labels match.
  - "Not private" frees that value only (`keep: [{ kind, vk }]`). An item from an older scan without `vk` must be
    scanned again before it can be freed.
- **Masks show:**
  - Aadhaar, cards and bank numbers: their last 4.
  - Emails: their first letter and ending, never the domain.
  - His always-blur words: "always-blur word #n" (their place in Setup).
- **A scan made with other settings** (a new word, blur or steadying switched):
  - It keeps playing its last clean copy, never the unblurred original, until the new scan is in.
  - Its record says `stale` and QC warns.
  - A reblur keeps the settings hash its items were found with, so the next render scans again.
- **QC `privacy.screen_scan` warns:**
  - when a scan read no frame
  - when a scan is out of date
  - when the clean copy changed after the render (the current clean sha comes from the database through
    `withCurrentPrivacy`)
  - Its details name kinds and counts, never labels (warnings reach Telegram), and it needs the laptop to acknowledge.
- **The cloud bundle** never carries `opts` (it hashes his words). `packed: true` marks a scan made on the laptop just
  before packing.
- **Other fixes:**
  - The scan keeps the recorder's mouse data.
  - A sideways phone recording is measured upright.
  - A failed "is OCR here" check is asked again next time.
  - No OCR text in error details.
  - Asset lists leave the scan out.
  - Derivatives are deleted only inside uploads.

## Limits, measured on real footage (23–24 Oct)

The test footage: the ChatGPT Plus video's phone-filmed laptop screen (79 s, 1080×1920, `screen_stab.mp4`).

- **A phone filming a laptop is the hard case.** Camera noise changes every frame, so every frame is read (158 for
  79 s). A scan took about 7 minutes on the laptop: steadying + OCR + the clean encode. A clean screen capture reads
  only the frames that change and needs no steadying.
- **Small, blurry text is often not read at all.** The address bar's checkout session link (`cs_live_…`) was never
  read by OCR on this footage. On the steadied copy it is mostly outside the picture after its zoom. This is why
  his own look and his "I checked it" stay required (privacy.media).
  - Advice for his recordings: record the laptop screen in the app (sharp text, the zoom follows his mouse) rather
    than filming it.
- **No idle speed-up on filmed footage.** Camera noise is never "still", so loading screens are not found there.
  It works on screen captures.
- **The cursor zoom works only for whole-screen recordings of the main screen's shape** (within 3%). For a window,
  or another monitor, the zoom follows what changes on screen instead.
- **False positives are blurred, not shown.** OCR noise that looks private is hidden, and he can mark it "Not
  private" in Studio.
