# Editor v2: a video editor that checks itself and learns from him

Plan approved 18 Oct 2026 (after reviews 99–104, which were hand-edited outside the app and whose defects were all
found by eye). Phases 1 and 2 are built on branch `feat/editor-phase1`; Phases 3–4 wait for his go.

## Phase 1: stop the repeat mistakes

### The critic (`src/critic/`, limits in `config/critic.json`)
Checks of the finished video itself, run inside QC (`src/qc/run.js`) after the render checks. Everything is measured
on this PC; no AI judges the video, nothing is uploaded. A fail blocks approval, so only an unambiguous measurement
fails; the rest warn and need his tick. A tool that cannot run turns its check into a manual one that says what to
look at.

| Check | Measures | Fails | Warns |
|---|---|---|---|
| `critic.loudness` | integrated LUFS and true peak of the published file, left/right balance | more than 2 LU off -14, true peak over -0.5 dBTP | sides more than 1.5 dB apart |
| `critic.word_ends` | speech up to a cut in the voice (`timings.cutTimes`), speech that stops dead into silence, speech at the very end | never | 30 ms or more of speech at such a point |
| `critic.transitions` | double exposures (one picture fading out over the next, found anywhere), empty frames after cuts | never | any |
| `critic.broll` | the page engine's own camera facts per page card (`timings.scenes[].pageFacts`) | a white band beyond 2 px | the camera moving within 0.9 s of the card arriving |
| `critic.cover` | eye openness on the chosen cover (MediaPipe, `scripts/creator/look/eyes_check.py`) | never | under 0.21 (a blink measured 0.11, open eyes 0.27+) |
| `critic.story` | a clip joined line by line: every script line in it or left out by him; his voice over each kept line (`src/critic/story.js`) | a line neither in the clip nor left out by him, or changed in the script after the join | a kept line with under 30 % speech |
| `critic.first_word` | when his voice first speaks in `voice_16k.flac` (the story check's speech gate) | never | after 300 ms |
| `critic.first_frame_motion` | the largest change between two frames in the first second (270×480 grey) | never | under 5/255: a still opening |
| `critic.static_stretch` | the gaps between the changes of picture the render recorded (`timings.visualEvents`: points, reveals, jump cuts, overlays and pop-ups in and out, split windows, the title, punch-ins); moving footage (`timings.movingWindows`: split clips, video overlays) is not still (`src/media/static-stretch.js`) | never | a still stretch over 4 s, or the first new picture after 4 s |

The render keeps the voice alone for the critic (`voice_16k.flac` in the render folder), since the finished sound has
whooshes and pops in it. Renders made before 23 Oct have no `visualEvents`/`movingWindows`; the still-stretch check then
infers the changes from the points, reveals and cuts, and an edit imported from outside the app (no points) is skipped.

Golden cases: `node scripts/golden/run.mjs` runs the critic on his real videos (pointers in
`AI-PopUp-work/golden/cases.json`, never in git): 102 must warn on its double exposures and the clipped "ko", 104 must
pass, the -11.4 LUFS stereo copy must fail, a blink on the cover must warn. Run it after changing the critic or its
limits. Any single file: `node scripts/critic/run.mjs <video> [--cover <image>] [--voice <audio>] [--cuts 1.2,3.4]`.

### Render fixes
- **Page cards** (`src/media/page-motion.js`, version `page-motion-v3`): the view stays on the page sideways as well
  as up and down; a page narrower than the card is zoomed to fill its width; a page shorter than the card gets a card
  of its own height (`fitCardToPage`), so no white band and nothing cut; the card arrives opaque and holds its first
  framing about 1 s before the camera moves (`HOLD_FIRST`); `cameraFacts` measures every frame for the critic.
- **Slides** (`src/media/split.js composeFace`): a split point's window cuts in once the slide is done (a fade over
  his moving frame showed two faces); back-to-back full-screen clips are one window (`slideEnds`), so his face never
  flashes between two cards.
- **Half screen either way round**: per video, his face on top (`faceTop`, as before) or the clip on top
  (`clipTop`), in Studio → AI Edit; the default in Setup → Presenter (`presenter.splitOrder`). The geometry is in
  `splitFrame(settings, order)` (`src/media/slides.js`): with the clip on top its content sits under the platforms'
  top icons and above the seam caption, and his face sits above the line where the platforms' caption and buttons
  start. Stacking, the slide direction, the lift into his window, captions, the progress bar and page cards follow it.
- **Sound**: the voice is made stereo explicitly at -3 dB a side; the true peak is measured on the encoded file and,
  when AAC lifted it over -1 dBTP, the sound is encoded again lower (`capTruePeak`); a whoosh on each cut to a new
  point in every layout.
- **Length**: Setup's maximum defaults to 88 s; the duration check says when a length is only outside his own target,
  with the platforms' real limits beside it (`durationCheck`); a Facebook cut that leaves points out is a warning
  naming each one for his OK, never a silent pass (`facebookVersionCheck`, `droppedPoints`).

### Never lose his words (`src/learning/`, migration 13)
- **Ledger** (`ledger.js`, table `feedback`): the 💬 Feedback box under each video (`public/js/views/feedback-box.js`),
  Telegram's 💬 button under a review video, `scripts/learning/add-feedback.mjs` for notes given outside the app, and
  what the app's tables already hold (rejection reasons, approval notes, ticked checks, AI Edit decisions, chat
  requests: `syncLedger`, re-runnable, never doubles). One `delivery` row per checked render.
- **Decoder** (`decode.js`, `decoder-seed.js`): his Hinglish (Devanagari too) sorted on this PC into the tags of
  `registry.js`; negation per clause; unsure wording ("speed thodi off") or unknown words get chips, and his pick is
  remembered (`feedback_phrases`). His words never go to any AI (his decision, 18 Oct).
- **Rules** (`rules.js`, table `learned_rules`): only from the closed list in `registry.js`. Suggested by a tag on two
  videos or by the starter pack; nothing happens until he confirms (Reports & learning → Rules, or under the feedback);
  undo any time, every change in its history. A prompt rule adds its own sentence to the storyboard and take prompts
  (`editPreferences`); a mute rule shows a warning he always ticks as noted (never a protected check, a fail or a
  manual check); a setting rule changes Setup on confirm and puts it back on undo.

## Phase 2: the app edits his takes like 104 (`src/edit/`, `src/content/story-plan.js`)
Setup → Presenter → "Joining your takes" = `lines` (the default; `points` is the older one-part-per-point engine).
Local only: no AI reads his takes here, nothing is uploaded.

1. **The story, line by line** (`tokens.js`, `lines.js`, `align.js`, `choose.js`): the script cut into sentences;
   every telling of each line in every take found by local alignment of sound-alike tokens (Roman script against a
   Devanagari or Latin transcript: "jhoothi" = "झूठी"); the best telling per line chosen for the whole video at once
   (coverage, a finished ending, fluency, and a bonus for staying in one take in order), neighbouring lines of one
   take kept as one piece so the pause between them is his own. A slip inside a telling ("case ka case", a filler, a
   repeat) and a sentence he added between two lines are cut out; a word the recogniser misheard ("partner CJ" for
   "personal cheez") stays. A repeat slip can go either way round (`alt`): the sound picks. A line no take holds is
   **missing** and waits for his decision; the other tellings are left out with why (a false start, a retake not used).
2. **Cut on his voice** (`cut.js`): 10 ms levels of the take (`levels.js`, on the file's clock) and a gate 22 dB under
   his voice (104 used -46 dB). A piece starts 30 ms before his first sound and keeps his last word's decay (60–250 ms).
   Pauses follow the point's layout: his face full screen, over 0.8 s kept 0.3 s; B-roll over him, over 0.36 s kept
   0.22 s (`pauseModes`). Sound in a gap nobody transcribed is a hesitation and goes. The recogniser drops "aaa" and
   false starts and stretches a neighbouring word over them, so a stretched word keeps only its own sound: at a line's
   start the extra sound sits before it, at a line's end after it, inside a line only a long (0.5 s) or clearly
   separate sound goes; a word-sized sound may be the word itself and stays. A cut-out goes between real quiet moments
   (the last before its first word, the first after its last). Edges go onto frames without letting a slip back in.
3. **The joined clip planned** (`plan.js`): pieces in the script's order with a pause between them from his own room
   (0.24 s inside a point, 0.3 s at a new point: the quiet after one piece, then before the next; never digital
   silence or a frozen frame); every word and line placed on the joined clock, each point's marker, the picture's cuts;
   optional pace 1.00–1.05 (per video on the story screen, default in Setup) with exact frames per part.
4. **The join** (`src/media/assemble.js`): more than 12 parts are joined in batches (Matroska with lossless sound, no
   B-frames), then concatenated with the picture copied and the sound encoded once, so no batch edge gets an encoder
   gap and the PC never holds dozens of decoders. Faster pace: picture retimed and held to its exact frames, sound sped
   up without its pitch (atempo).
5. **The clock**: a phone starts a take's sound 0.12–0.15 s after its picture. Transcription sound is now padded onto
   the file's clock (`soundArgs`: `first_pts=0`; transcripts saved with `clock: 'file'`); an older transcript is moved
   by the take's measured offset (`takeLook.offset`, `transcriptShift`). Both engines cut on the file's clock now.
6. **What the render gets**: the joined clip with its transcript (`clock: 'file'`), `markers` (each point's start), and
   `joinedFrom` { engine 'lines', `tight` (the render never tightens these pauses again), speed, segments, `cuts`
   (speed-aware), lines, pieces, rules }. Captions (`src/edit/captions.js`): the script's own words in his spelling,
   each timed by the word he was heard saying; a line he left out is not captioned.
7. **The story screen** (Studio → AI Edit → Takes, `public/js/views/studio-story.js`): each line kept (take, time, play
   exactly that part) or in no take (why; "Leave it out", or wait for a take); what was cut out and why; the tellings
   left out; the pace. The join stays off until every missing line has his decision; a point with nothing recorded
   can be taken out of the script from there. Routes: `PUT /api/content/:id/takes/lines/:lineId` {decision},
   `PUT /api/content/:id/takes/speed` {speed}.
8. **Learnable pace and pauses** (`registry.js` kind `param`): "too fast" can suggest `edit.pace_slower` /
   `edit.pauses_longer`, "dragging" `edit.pace_faster` / `edit.pauses_shorter`; each confirm moves Setup one step
   (0.02x; 10 % of the pauses) within hard limits, undo puts it back; the join names the rules that shaped it.

Tests on his real 104 takes: `test/edit-cut-104.test.js` and `test/edit-plan.test.js` (fixtures: the transcripts and
10 ms loudness of the three takes, no sound) — every kept word keeps its sound, the stumble, slip, afterthought and
the hidden hesitations stay out, the length lands where the approved hand edit did; `test/takes-lines.test.js` joins
real files end to end.

### The re-hearing (critic v2, on demand)
`scripts/critic/recheck-kaggle.mjs` hears a finished video again on Kaggle (Whisper large-v3, the app's own
transcription job) and looks for every script line in what was heard (`src/critic/heard.js`):

    ASM_DATA_DIR=<the app's data folder> node scripts/critic/recheck-kaggle.mjs --content <id> \
      --token-dpapi <his DPAPI token file> --expect-owner <kaggle user> [--voice <voice.wav>] [--edl <edl.json>]

- His decision (18 Oct): run it on his brother's account, **kaykaypal**. The token file is his DPAPI file
  (`...\kaggle-access-20261009\.private\kaggle-token-bhai.dpapi`); it is decrypted in memory only, and the owner is
  checked before anything is uploaded. Only the sound goes up; the dataset and notebook are deleted and the deletion
  is checked. The app's database is opened read-only.
- Re-hear the **voice alone**: the render's `voice_16k.flac` is used when it exists, or name a file with `--voice`.
  On 104's full mix, music under the voice made Whisper drop 11 lines it could not read; on the voice alone, every
  line was found or its voice was there.
- Statuses: heard; mostly heard (the words not heard are listed); unclear (his voice is where the line should be,
  the recogniser did not read it: check by ear); missing (silence there); not heard (no room to tell, e.g. at the
  very end). A word missing at a cut is flagged only when his voice runs into the cut. Whisper's word times are
  approximate, so a flag means "check", never a fail; the level-based `critic.word_ends` is the clip check.
- 104 (18 Oct, before its 10:00 publish): no line missing; 3 lines skipped by Whisper with the voice present
  (11.6–24.8 s); the "tip" flags at 25.4 s and 28.9 s sit inside kept parts of the edit (not clipped).
  Reports: `AI-PopUp-work\rechecks\104-20261018*\report*.json`.

## Phase 3: his look and a crash-proof render (his go, 18 Oct 2026; built in slices, each deployed on its own)
Everything on the laptop with ffmpeg and the tools already there: ₹0, nothing downloaded, nothing of his face sent
to Kaggle (Kaggle stays a choice he makes, CLAUDE.md "ask first"). Measured, not guessed: review 104's approved
polish is the reference (`AI-PopUp-work/rechecks/look/`: raw vs approved frames, `fit2.mjs`, `module-check.mjs`).
- **3.1 Look, level 1 (`src/media/look.js`).** One luma curve per clip, fitted to the face and the wall measured in
  the presenter's own crop (median of frames every few seconds), lifts the face and eases a bright wall (104: face
  111 → 124, wall 179 → 173; the module lands at 123 / 170, warmth exact), then light hqdn3d, a touch of warmth, a
  little vibrance and luma-only sharpening, inside the presenter encode (no extra encode). Per video
  `presenter.look` = polish | original: a new camera presenter takes Setup's default (polish, his decision 1); a
  package without it stays as recorded, so no approved video changes by itself. The render fingerprint carries the
  look only when it is on. Covers come from polished frames (PLAYBOOK §19). The studio keeps its own grades.
- **3.2 Look, level 2: depth (`src/media/depth.js`, built 19 Oct 2026).** `presenter.look` = depth: 104's wall
  softly blurred behind him (sigma 5 px of a 1920-high picture), 7% darker and a touch cooler (red/blue gains), with a
  fine luma grain put back on it; him on top with exactly the 3.1 polish, applied inside that clip and not again in
  the presenter encode. His matte comes from the studio's cut-out (`matte.js cutOut`: MODNet here, RVM in the cloud
  render) with the studio's edge finish; the clip and its matte are cached with the studio clips (one 1.5 GB budget),
  and the matte also puts the opening title behind his head. The room is a normalised blur of the room for certain
  (the matte at most 24/255, 3 px clear of him), with the plain blur where no room is near: on a test clip the wall
  beside him is 0.4 levels off (a plain blur: 5.5), and a hazy patch of the matte stays wall (without the fill:
  black). Measured on his 6 Oct take: the matte ~3.6 s and the composite ~4.7 s per second of video on the laptop,
  about 7 minutes more for a 60 s video, the first render only. A quick look shows the polish without it.
  Evidence: `AI-PopUp-work/rechecks/depth/` (depth-probe, halo-check, speed-check); tests: `test/depth.test.js`.
- **3.3 Fewer re-encodes, staged render.** His face is encoded five times today (join crf17 → studio → presenter →
  compose crf16 → final crf20): one high-quality face track instead, and stages (voice, face, B-roll, compose,
  captions, final, cover) with content-addressed keys, atomic writes and a manifest, so a crash resumes and a B-roll
  or caption change re-renders only that stage; a disk check per stage and a size budget with oldest-first clean-up.
  - **3.3a (built 18 Oct):** every intermediate at crf 12, the master medium crf 18 (VMAF +2.2).
  - **3.3b stage cache (`src/media/stage-cache.js`, built 19 Oct):** his cut clip, the presenter track, the scenes,
    stock clips, the composed picture and the split stack are kept by a key of everything the stage is given (files
    by sha256, image sequences frame by frame), the media/core code and the ffmpeg build; each stage is handed only
    what its key holds (the presenter gets `pkg.presenter`, not the script), so a result is never reused for other
    inputs. Copies, not links; written whole then renamed; kept only when MIN_FREE_BYTES + 2 GB stay free; a 2 GB
    least-recently-used budget; a render that needs the room empties the cache first; quick looks keep nothing (the
    cut clip is shared). Measured (`AI-PopUp-work/rechecks/stage-cache/speed.mjs`, 30 s 1080x1920 face-first, the
    production encoders): first render 124 s, the same video again 48 s, after one card changed 61 s. The cut clip
    is now crf 12 like the other intermediates. The final encode always runs. Tests: `test/stage-cache.test.js`.
- **3.4 Calibration and a golden gate.** Critic checks carry their numbers; his verdict history per check (ticked
  as it was vs. fixed) with Wilson intervals suggests "mute" or "stricter" in the Rules panel, for his confirm;
  protected checks never move. Fix first: `critic/config.js` ignores the `story` block of critic.json. A learned
  rule must not break a golden plan (104's fixtures) before it goes live.
  - **Built 19 Oct.** `src/learning/calibrate.js`: on each video he approved, every warning is one observation, left
    as it was (ticked on the approved render) or fixed (warned earlier, passes on its own on the approved one); notes
    from a rule and revoked approvals are not evidence. Wilson 95% range of "left as it was"; a mute is suggested
    (Rules panel, his confirm) only for a craft warning with a rule in the closed list (hook formula, hook length,
    phrasing, recording advice, Hinglish verb ends), on 5+ videos, the range's low end (unrounded) at 60% or more.
    Honesty, rights, privacy and critic checks are always asked. On his history (19 Oct): "hook said in the first 3
    seconds" left as it was on 9 of 9 videos (70–100%) is suggested; "hook formula" 9 of 10 (59.6%) not yet.
    "Stricter" is shown as information ("you nearly always fix it"), not a rule. The panel lists every warning.
  - `src/learning/gate.js`: a rule that changes how his takes are joined (Setup `aiEdit.*`) goes live only if review
    104, planned again from its takes (test/fixtures) with the new value, keeps its lines in order, his pace within
    1.00–1.05x, every pause between pieces at 0.13 s or more (102's rushed 0.12 s) and its length within 10%;
    refused, the rule stays suggested and Setup is unchanged. Today's limits already keep 104 clean (pauses x0.6 →
    0.144 s); the gate guards against wider limits or planner changes. Where 104's takes are not, it says so.
  - `src/critic/config.js` reads the `story` block. Tests: `test/calibrate.test.js`.
- **Audio (with 3.1/3.3, measured on his takes first):** high-pass, light afftdn, ffmpeg's de-esser, two-pass
  loudness at −14 LUFS / −1 dBTP.
  - **Already in the app (checked 19 Oct):** `src/media/voice-clean.js` measures each recording's noise floor in its
    longest pauses and sets the chain from it (80 Hz high-pass, afftdn 6–16 dB with that floor, a gentle expander
    between words, −2 dB at 250 Hz / +2 dB at 4 kHz, de-esser, a gentle compressor; the filter delay measured with a
    click and removed, so lip sync holds); the two-pass loudness and the true-peak cap are in render.js. Nothing to
    add here.
- **The join on real takes (found 19 Oct by the end-to-end run below):** review 104's three 1080x1920 phone takes
  failed to join — "Error while opening decoder: Resource temporarily unavailable" on the 7th of 12 decoders with
  2 GB free (each decoder took a thread per CPU with its own frames; the tests' small takes never showed it). Each
  input now decodes on 2 threads (`assemble.js DECODE_THREADS`), the join's x264 runs on the CPUs it has, FFmpeg's
  "out of memory" also reads a decoder or thread that could not start (`ffmpeg.js isOutOfMemory`), and a join that
  still runs out is tried again with half as many parts per FFmpeg, down to one (the same clip, slower). The x264
  cap no longer mistakes a decoder's `-threads` for the encoder's (`memory.js`).
- **End to end on his data (19 Oct):** `AI-PopUp-work/rechecks/e2e-20261019/e2e-104.mjs` copies the live database
  (VACUUM INTO, read-only), makes a new draft with 104's script and cards, adds his three real takes
  (`edit-oct17/norm`) with the golden fixture's words, plans line by line, takes out the closing point he never
  recorded (as he would), joins, sets the depth look, renders, runs critic + QC and renders again (stage cache). No
  server or worker runs; nothing is published or sent; the live app's data is not touched. `E2E_RENDER=0` stops
  after the join and runs the critic's word-end check on the joined clip (for a PC short of memory).
  - **What it showed (19 Oct):** plan 22/22 lines, the slip and both asides cut; join 33 parts, 97 s; render with
    depth OK (look applied), −14.0 LUFS / −2.8 dBTP; the same render again 390 s instead of 4,583 s (the first ran
    with 436 MB of memory free: the cut-out took 2.7 s a frame); QC ran (the closing point was never recorded, so
    "no CTA" fails, as it should). Two cutter faults, both fixed in `src/edit/cut.js`:
    - **A clipped last word at a transcript edge.** The next word's transcribed start was a wall: 104's "AI ko.
      Chalo" has "chalo" written into the decay of "ko". Where his word still sounds at the wall, unbroken from its
      middle, the cut now follows the sound to the first quiet (3 windows) within the time the word needs
      (`expectedOf` + 0.1 s), never into the next sound (`soundEndAfter`; `soundStartBefore` at a piece's start). Words
      said in one breath keep the transcript's edge.
    - **A drawn-out word chopped mid-sound.** "ki…" rang 0.42 s past its 40 ms of transcript and was cut 0.1 s in as
      "a hesitation nobody wrote". A word's own unbroken sound may now ring up to 0.6 s past its transcribed end
      (`DRAWL`), as the edit he approved kept it; held on longer, it is still a hesitation.
    After both: the critic passes every one of the 32 cuts and the clip's end ("no word cut off"). Tests:
    `test/edit-cut.test.js`, `test/edit-cut-104.test.js` (the fixture's real levels: "ko" whole with its decay,
    none of "chalo").
  - **The run's own lesson:** the golden fixture's words are on the take sound's clock; the harness must add the
    fixture's offsets (0.12–0.15 s), as app-made transcripts are read from the first sample. Without them every word
    sat 0.13 s early and the end looked clipped twice over.

## Phase 4: learning that compounds (after Phase 3; its numbers grow with every video)
- **4.1 Fixes first:** Facebook's average watch % reads Instagram's field (`metrics.js`), Facebook is left out of the
  learning (`learning.js`), and kindSignals reads the newest render, not the published one.
  - **Built 19 Oct:** Facebook's share from `fb_reels_avg_watch_time` (replays included, capped at 100%); the
    rankings and experiments read YouTube, Instagram and Facebook, each on its own; kindSignals reads the render his
    approval names (post → approval → render), the newest only for a post without one. Tests:
    `test/analytics-fixes.test.js`.
- **4.2 Where viewers left, and maybe why** (`src/learning/retention-report.js`): per YouTube video, the drops
  beyond the curve's own decay (changepoints on the 100 points), each mapped to what was on screen within 2 s (a
  cut, a B-roll start, the hook's end), written as a hypothesis, never as the cause.
  - **Built 19 Oct:** the curve on the published render's clock, a single noisy point smoothed (3-point median); the
    hook's number at 3 s; drops = runs of steps losing viewers at 2.5x the video's median pace or more, 3% of
    viewers at least (the last 5% left out); rewatches (+2%). Next to each drop: a point starting (with its first
    words), B-roll coming on, a cut in his take, the hook's end, the caption he was saying (the render's SRT), and a
    guess to test for the strongest of them. Under 100 views it names no drops; a video finished outside the app
    gets times only (no timeline here); every report says one video is not a pattern. In Results → a post's metrics,
    under the curve. No curves have been collected yet (19 Oct): it starts with the first. Tests:
    `test/retention-report.test.js`.
- **4.3 Experiments:** one edit setting at a time; P(better) from a beta-binomial over at least 4 videos per side;
  nothing changes without his "haan".
  - **Built 19 Oct, with the video as the unit** (`src/analytics/bayes.js`): a rate is taken per video from its
    counts and pulled toward the experiment's own rate by 10 views' worth (empirical-Bayes shrinkage: a 20-view video
    cannot swing it); an average is taken per video; the variants are compared by a Bayesian bootstrap over videos
    (Dirichlet(1) weights, seeded). A pooled beta-binomial was rejected: it lets one video that took off decide (one
    video at 10% from 10,000 views and three at 1%, against four at 2%: pooled P = 1.000; per video P = 0.69). A
    lead needs 95% either way and the minimum videos per side; the result shows P(better) and the median
    difference's interval. A skip rate reads the right way round (the older verdict named the variant with more
    skips as ahead). Rules still change only with his "haan". Tests: `test/experiments.test.js`.
- **4.4 Edit chat, more words, still no AI for them:** put a line back, drop a line, pace, pause per layout, trim.
  - **Built 19 Oct** (`src/content/edit-chat-takes.js`, before the layout parser and the AI): for a video joined from
    his takes, his pace (±0.02x, 1.00–1.05, or "1.03x"), the pauses kept between his sentences (±10%, x0.6–x1.4, a
    new per-video `takePlan.pauseScale`, as `speed`), and a line no take holds (left out, or back to waiting:
    `decideLine`, moved to story-plan.js). Read clause by clause, the way he means it: "tez karo" (make it fast)
    speeds up, "tez lag raha hai" (it feels fast) slows down; "speed thodi off" or a change of mind mid-sentence is
    asked back ("Tez ya dheema?"); any negation ("nahi", "mat", "na karo", "don't"; not the polite "karo na") is
    asked back, never read as the change it negates; a line request needs the word "line"; pace, pauses and a line
    can go in one request. Devanagari works. Each change is a new version joined again from his takes (point-order.js
    `saveJoinedChange`), recorded as a chat decision. Tests: `test/edit-chat-takes.test.js`.
  - **Finished 19 Oct: a line in a take, pauses per layout, trim by lines.**
    - A line a take holds can be left out and put back (chat and the story screen). A new decision `drop` (beside
      `leave`, which still lapses once a take holds the line: he recorded it to use it) keeps the line out of the
      chooser (`choose.js` `drop`): it shows as `dropped`, still playable, and a piece around it is cut in two, so its
      words are never joined. The last line of a point that is in a take is never dropped (to drop the point, it comes
      out of the script); every line of a point dropped in an older plan is named as his at the join. The critic's
      story check counts `leave` and `drop` as his.
    - Decisions follow their words: `decisionsOf(plan, scenes)` keeps a decision only while its line still says the
      same thing, so a sentence added before one never carries his drop onto another sentence.
    - Chat names a line by point and number ("point 2 ki line 2"), by "pehli/doosri/aakhri/last", or by its words in
      double or curly quotes ("ye line hata do: “kisi ko pata nahi chala”"; matched on 75% of the quoted words, clearly
      ahead of the next line; the quoted words are never read as his request). A point with several lines and no number
      is asked back with the lines listed. "wapas daalo / rakho" puts a line back (or lets a line no take holds wait
      again); "sab wapas daalo" puts all back. Leaving out and putting back in one request is asked back.
    - Pauses per layout: `takePlan.pauseScales: { face?, broll? }` beside `pauseScale` (a layout without its own
      follows it; Setup's after that: `pauseScalesOf`). "face pe pause lambe karo", "b-roll / half screen pe pause
      chhote karo", both in one request (the second clause inherits the pauses); "pause lambe karo" moves the base and
      each layout's own scale by as much. The cutter scales each layout's pause rule on its own (`cut.js scaledRules`
      takes a number or { face, broll }); the pause between pieces follows the layout the piece ends on. x0.6 keeps
      every kept pause at 0.13 s or more (review 104's takes). The story screen has a select for each.
    - Trimming works by lines: chat says so with an example ("point 1 ki line 2 hata do"); a single recording is told
      to come in as takes.
    - Choosing the takes again keeps the video's pace and pauses (the pauses were lost there before).
    - Decisions kept as values only: `takes.line` { decision: leave | drop | back | wait, inTake, role },
      `takes.pauses` { layout, scale }, chat ops `line.drop`, `pauses.broll`, ...; the "How he judges" page counts them.
    Tests: `test/takes-lines.test.js`, `test/edit-chat-takes.test.js`, `test/edit-plan.test.js`, `test/api-takes.test.js`.
- **4.5 PLAYBOOK lessons as tests,** and a "How he judges" page built locally from his confirmed rules and ticks
  (his words never go to an AI).
  - **Built 19 Oct.** `src/learning/lessons.js`: 16 lessons from AI-PopUp-work/PLAYBOOK.md (pace cap 1.05x, no pause
    under 0.13 s, the B-roll/face pause rules, Facebook's 90 s, story lines never dropped, opaque cards, no white
    bands, stereo at -3 dB per side, -14 LUFS / -1 dBTP, cover eyes, polished covers, the phone's sound clock,
    literal B-roll, polish only, the depth recipe, one heavy job), each checked against the code that keeps it
    (`test/playbook-lessons.test.js`: a loosened rule fails with its lesson). `src/learning/how-he-judges.js`: the
    page from his confirmed and suggested rules, his QC ticks (calibrate.js), the tags his feedback keeps naming,
    his AI Edit choices (looks, pace, chat changes, lines, cards, half-screen order; values only, never a chat's
    words) and the lessons; Reports & learning → Rules shows it and saves `data/learning/HOW-HE-JUDGES.md` for the
    editor to read. Tests: `test/how-he-judges.test.js` (his words never on the page).

## Who owns what (Codex also edits this repo)
- New, editor v2 only: `src/critic/`, `config/critic.json`, `scripts/critic/`, `scripts/golden/`, `src/edit/`,
  `src/content/story-plan.js`, `public/js/views/studio-story.js`, `scripts/creator/look/eyes_check.py`,
  `test/critic.test.js`, `test/split-order.test.js`, `test/edit-*.test.js`, `test/takes-lines.test.js`.
- Shared files changed with small, commented hooks: `src/media/render.js` (voice copy, effects, split order,
  page facts and split order in the timings), `src/qc/run.js` (the critic), `src/qc/checks.js`, `src/media/split.js`,
  `src/media/slides.js`, `src/media/page-motion.js`, `src/media/fb-version.js`, `src/content/presenter*.js`,
  `src/web/api-storyboard.js`, `src/web/api-presenter.js`, `public/js/views/studio-aiedit.js`, `public/js/views/setup.js`;
  Phase 2: `src/content/takes-job.js` (engine switch, clock), `src/media/assemble.js` (batches, pace),
  `src/cloud/asr-kaggle.js` (`first_pts=0`), `src/media/transcript.js` (`clock`), `src/media/take-measure.js`
  (offset), `src/media/render.js` (no second tightening, speed-aware cuts, heard captions), `src/content/package-schema.js`
  (the lines plan), `src/content/point-order.js`, `src/web/api-takes.js`, `public/js/views/studio-takes.js`.
- Bundle 1 (22 Oct), new: `src/critic/timestamps.js`, `src/content/storyboard-keep.js`, `src/media/bounce.js`,
  `src/media/waveform-peaks.js`, `src/web/api-hooks.js`, `src/web/api-waveform.js`,
  `public/js/views/studio-qc-player.js`, `public/js/views/studio-hooks.js`, `public/js/views/studio-transcript.js`
  and their tests. Small hooks in `src/qc/hook.js` (`hookChecksFor`), `src/content/storyboard-job.js` (kept
  choices), `src/media/split.js` (`aiFill`), `src/media/render.js` (bounced clips), `public/js/views/studio.js`,
  `public/js/views/presenter.js`, `public/js/views/studio-aiedit.js`, `src/server.js`, `src/web/phone.js`.
