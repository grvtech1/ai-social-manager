# AI PopUp: project instructions

This is a local YouTube Shorts / Instagram Reels app for the channel @aipop_up (AI + tech, Hinglish).
- The creator is a beginner with a **₹0 budget** and little recording time.
- The goal is finishing real videos, not building platform features.
- Background on the editing references: `knowledge/reference-analysis.md`. Read it only when it matters; do not re-analyse the videos.

## New laptop, and how this app connects to the other repos
This repo is one of three systems that git does not link. Before restoring anything, read
`Documents/AI-PopUp-review/126-NAYA-LAPTOP-backup-aur-restore.md` (section 0 is the map; the same guide is the README of the private
GitHub repo `grvtech1/aipop-backup`) and `Documents/AI-PopUp-work/README.md`.
- **This app** (`grvtech1/ai-social-manager`): clone, `scripts\setup.ps1 -InstallFfmpeg`, restore the data from the Drive vault, re-enter keys.
- **Stage engine** (`grvtech1/aipop-stage-engine`, in place at `Documents/AI-PopUp-work/reels/_stage`) makes paper + presenter reels. The app never
  runs it: a finished reel arrives as a file through `AI-PopUp-work/tools/app/import-finished.mjs` (repo `grvtech1/aipop-tools`, with
  `reels/engine/make_import.py` from `grvtech1/aipop-reel-engine`) and is filed as a **draft**. The app holds a
  read-only snapshot of 11 Stage files in `src/reels/engine/vendor-stage/` (`node reels/_stage/render/app-drift.mjs` shows how old it is).
- **3D reel engine** (repo `grvtech1/aipop-3d-kit`, in place at `AI-PopUp-work/reels/_kit3d`): source `runner/`; `src/reels/engine` is a copy made by
  `test/engine/sync-from-upstream.mjs`. Never edit the copy; fix the runner and re-sync.
- **Riso engine** (repo `grvtech1/aipop-riso-engine`, in place at `AI-PopUp-work/reels/_riso`) makes the "AI andar se" series (Ep.2-10 filed as
  drafts by 1 Dec). Today the whole pipeline runs outside the app and files through the same import route; its state, draft ids and steps are in
  `reels/_riso/docs/STATUS.md`. In the app: `src/riso/` (timeline, stills, voice, render, file, each on his press), `src/web/api-riso.js`, v2 page
  `public/v2/features/series/`, behind setting `risoReels.enabled`, with local-only paths `risoReels.workDir`, `.libDir`, `.pythonExe`, `.scratchDir`
  (set in `data/local-tools.json`). The drawings come from an engine pack: change the engine in its own repo, then `sync.mjs --pack`.
- **Effects engine** (zoom, whip, marker, page, stamp ... on his own footage): `src/footage-fx/` here is its home. The private repo
  `grvtech1/aipop-effects-engine` (in place at `AI-PopUp-work/reels/_effects`) is a copy: after a change here run `npm run sync` and `npm run check` there.
- The work folder's code is in seven small private repos (stage-engine, riso-engine, 3d-kit, reel-engine, effects-engine, tools, skills), each re-attached
  after a restore (guide section 5). Its content and data (one folder per reel, carousels, avatar data, notes) are in no repo, only the nightly backup
  (`grvtech1/aipop-backup`, Drive).
- Windows user must be `Gaurav`: engine scripts and Claude's memory use `C:/Users/Gaurav/...` paths.

## Run and test
- Start the app: `scripts\start.ps1`. Stop it: `scripts\stop.ps1`. The dashboard is at http://127.0.0.1:8787.
  - After changing app code, stop and start it again: the worker keeps running old code until then.
- Run the tests of a change: `npm run test:affected`, or single files with `node --import ./test/env.mjs --test test/<name>.test.js`. The whole suite
  (`npm test`, about 1,600 files) takes hours on the laptop: once before a release, with nothing else running.
- Renders use the local laptop or a Kaggle T4 (free quota, see `docs/CLOUD.md`). Check the worker/queue state in the app (Operations) instead of assuming an earlier outage.
- To try a render without touching real data, render a copy of the database with `ASM_DATA_DIR` pointing at a scratch folder.

## Current policy (updated 28 Oct 2026): the one source of truth
Skills follow this section. Dated incidents and old settings are evidence in `knowledge/production-history.md`, not rules.

### Routes
- **Camera route** (his real face and voice; his preference): skills `take-cleanup`, `screen-demo-prep`,
  `video-review`. Screen tutorials are this route with a screen recording.
- **Full-AI reel:** an AI voice with real footage, captured pages and drawn visuals, no face. The voice he accepted (20 Dec) is Sarvam
  `shubh`, made outside the app while there is credit; else his own cloned voice (VoxCPM2). The app itself can use his clone on free Kaggle.
  - Skill `aipop-reel` (shared with Codex in `Documents\AI-PopUp-work\skills\aipop-reel`); which skill for which job: `ROUTER.md` beside it.
  - The voice is never sped up or pitch-shifted.
- **Avatar route: PARKED** (28 Oct). The HOM Stage 2 avatar was rejected, and the best engine costs ~$7–8 a video
  (₹0 rule). Use it only when he asks. Skill `ai-twin-video`. Reference-conditioned synthesis is not a "trained"
  avatar: say "trained" only if a model was actually fine-tuned.
- **He picks the route per video.** All routes use the same gates, labels and approval.

### Spending, downloads and uploads
- **No new spending:** no paid APIs, no new subscriptions or trials, no GPU rental. Never start a trial or plan implicitly.
- **Entitlements he already has** may be used for their purpose:
  - Google AI Pro: Flow/Veo credits on 2 accounts. Direct Veo API generation is off (Google Cloud billing; needs a
    separate authorization).
  - The free Kaggle GPU quota on his own account (grvpal1); his brothers' accounts only on his word, never rotated
    automatically.
  - ElevenLabs Creator credits: not used unless he says so (his 18 Oct rule).
  - The Adobe Creative Cloud trial (6 Oct): ask him before any use.
- **Ask first, once per bounded operation:** new downloads, dependencies or models; cloud runs; any upload of his media. State the need, the source and licence, size and runtime, retention and cleanup, time and cost, then wait for his go.
  - His consent to use his own face and voice is given: do not ask for it again.
  - Laptop limits: 16 GB RAM, Intel i5, no NVIDIA GPU. Ask before Docker.
    - One heavy job at a time (render, full test suite, big encode).
    - Renders fail with out-of-memory when the commit charge nears its ~23.8 GB limit, so close other apps first.
    - Under 3 GB free on C: the app starts no new video (`MIN_FREE_BYTES` in `src/ops/prune.js`); aim for 5 GB or more.
- **No permission needed:** local inspection, relevant edits and mocked tests.
- Never publish, and never upload his media to a new external service or a public dataset/notebook, without his yes in chat.

### Sources and outputs
- **Originals are never modified, overwritten or deleted:** `Downloads\Mobile Devices`, `Documents\AI-PopUp-review`, `Documents\AI-PopUp-twin-kit`.
- Derivatives and candidates go to new files. Every cloud attempt gets its own run folder: `run-kaggle.mjs` refuses non-empty or protected folders and never deletes.
- **Avatar sources** come only from the current reference manifest: `Documents\AI-PopUp-twin-kit\v2-2026-10-07\reference-manifest.json`.
  - Check it with `node scripts/creator/twin/check-references.mjs <manifest>`.
  - Times are source-local. A run records how the assembled base maps to them (`in/sources.json`).
  - Glasses and no-glasses footage are never mixed in one continuous take.
- Keep anything needed later outside the session's temporary folder: it was cleared once.

### Look
- His face, skin, hair, eyes, mouth and hands stay his own: no face restoration, upscale, generation or reshaping.
- **Light polish is allowed** (his decision, 18 Oct 2026, after asking on 101 for "colour polish, sharper, less noise"):
  a brightness/exposure lift, sharpening, a light denoise, a touch of warmth, and removing the glare of a screen in his glasses.
  - It never changes his features. In the app it is a per-video switch (Studio → AI Edit → Look: light polish, polish + depth, as recorded), light polish by default for new camera videos (`src/media/look.js`, docs/EDIT-V2.md Phase 3). Glasses-glare removal is not in the app yet.
  - **Polish + depth** (`src/media/depth.js`): the same polish on him, and his own room softly out of focus behind him, a touch darker and cooler. The room is only blurred, never replaced or generated; YouTube lists background blur among the effects that need no AI disclosure.
  - Reviews 101–104 used exactly this (AI-PopUp-work/edit-oct17/v104/polish104.py: gamma lift, a touch warmer, unsharp mask, glasses glare); that is the reference.
- The studio background and a T-shirt recolour are **candidate edits**.
  - Each needs source-based edge checks (hair, ears, glasses, collar, fingers).
  - When a composite fails, his original room is the fallback.
  - Never on a first identity test.
- A generator's visible watermark is never removed or cropped.

### Honest labels
- AI-made media always carries labels on screen and on both platforms.
- A generated mouth or cloned narration is never described as a recording.

### Review and approval
- **Measurements are diagnostics; they never approve.** Unknown or skipped = needs-review. A finished cloud job is technical output, not quality.
- **His judgments are the app's manual checks on the exact render:**
  - camera route: `creator.delivery`, `creator.visuals`, `creator.payoff`
  - avatar route: `creator.avatar_identity`, `creator.voice` (cloned voice), `creator.delivery`, `creator.visuals`, `creator.payoff`
  - Only he acknowledges them; Claude never does. A new render or version needs them again. A privacy tick does not cover them.
- **Human-only** (Setup → Review) is his setting: never change it. When it blocks the avatar route, say so plainly; do not work around it.
- **Previews:**
  - A clearly marked diagnostic or needs-review preview may go to him at any time, with a short preview packet: what changed, what was measured, what only he can judge, the file paths.
  - A preview is not an approval and is never published. Production approval waits for every required judgment.
- **Progress words:** intake, authorization pending, queued, running, technical output, failed, needs-review, creator approved. Time estimates are ranges, not promises.

### Engineering scope
- New screens go into `public/v5/` only (`?ui=3`, the paper desk look he approved on 25 Dec): one folder per screen (`*.api.js`, `*.model.js` pure,
  `*.view.js`, `*.route.js`, `*.actions.js`), words in `strings/`, look in `css/tokens.css` and `css/components.css`. `public/v2/` (`?ui=2`) and
  `public/js/` are the older screens: repair them, add nothing.
- Real app code changes: tests of the files you touch.
- Media changes: media evidence (crops, continuous playback, the real source side by side).
- For a bounded clip experiment, add no new test frameworks, Playwright installs, skeleton projects or multi-agent rewrites.

### Commit format
`<type>: <description>`.

## Confirmed creator preferences
These are from the creator's own words; add only confirmed ones.
- **Scripts.** Spoken Hinglish that must "not sound AI content at all" (9 Oct). Every line ends on the verb (…hai,
  …karo, …milega).
  - Line lengths vary: short check-ins, normal lines and one longer explanation per point. Spread ≥ 0.35; the old
    fixed "6–14 words" rule made scripts sound read out.
  - Cut a point, never the grammar. QC checks: `writing.spoken`, `writing.rhythm`, `writing.human`.
  - **Connect first** (24 Oct): the first line names the viewer's situation and problem; the payoff comes within
    ~5 s; chapters give a visible thread.
  - **No length cap** (20 Oct: "jo better ho wo karo").
- **Screen content.** Do not show text that just repeats the narration. Show the real thing: screen recordings, numbers, steps.
- **Layout.** Face full frame for talking. Split for tutorials and proof, with a full-screen cutaway when text would be too small.
  - Each point: his face, half screen or full screen (Studio → AI Edit). Each video: on a half screen, his face on top or the clip on top (18 Oct 2026, his choice per video; Setup holds the default).
  - The clip on top keeps a page or headline clear of the caption and buttons the platforms draw over the bottom quarter; his face below stays above that line.
- **AI B-roll (2026-10-06).** A realistic AI clip in the lower half, matching what he is saying on that point, with his face on top.
  - It must be LITERAL. No literal shot means no B-roll: his face with word pop-ups. See the `broll-shots` skill.
  - Clips are made in Veo with a 16:9 prompt (`src/content/veo-prompt.js`), always tagged "AI-generated", shown whole (the Veo watermark stays).
    The app can also make AI clips with LTX-2.x on a free Kaggle T4. Real Pexels footage (picture only, credited)
    comes before AI clips.
  - Never used on a demo point; demos show the real screen. A reel about an AI product shows only official demo
    footage or the real product.
- **Face and lips.** Never covered by graphics. Captions go below the face; when no readable band fits, above the
  head, else in a reserved header band (28 Oct, `captions.js`). The last two are a manual QC check.
- **Look.** His real face; AI-generated looks did not resemble him.
- **Production direction (2026-10-07, his words; the target for every upcoming video):**
  - Hand gestures only where they naturally support the explanation.
  - A different T-shirt and posture in each video; expressions and body language that match the topic and his personality. (Posture and gestures cannot be invented from existing footage: they come from the chosen source segments.)
  - A realistic, thoughtfully designed studio or modern workspace for AI and tech education: soft light, natural depth, uncluttered, subtle AI PopUp branding, small variations within one brand identity, perspective/shadows/colours matched. (A candidate edit, see "Look".)
  - Never traded away: his real face, voice and natural expressions; facial detail, clothing, lighting, colour, audio clarity, readable demos, pacing and storytelling. Each video teaches something useful.

## How to make a video (skills and tools)
- **Start with the skills map:** `Documents\AI-PopUp-work\skills\README.md`. It covers which skill does what, the
  flow per route, and the local rules that override every skill, including upstream ones like HyperFrames.
- Skills in `.claude/skills/`:
  - `aipop-video`: the whole flow, every route
  - `hinglish-script`
  - `take-cleanup` (camera route)
  - `screen-demo-prep`
  - `broll-shots`
  - `video-editor`: 7-step full-screen editor (`#/videos/<id>/edit`), keyboard shortcuts, Edit Room, 16 Motion Effects (`src/moves/`), Suggest edits + Changes log, Shots assembly
  - `full-ai-and-reels`: headless AI voice (`kokoro` / `indicf5` / `voxcpm2`) + R3 3D Reel Engine (`engineReels`)
  - `video-review`
  - `ai-twin-video` (avatar route, parked)
  - `repo-architecture`: worktree isolation, v1/v2 UI boundaries, hot files, domain test scripts (`test:editor`, `test:v2`, `test:qc`, `check:skills`)
- Shared skills in `Documents\AI-PopUp-work\skills\`:
  - `aipop-reel`: full-AI reels, from the voice takes to the finished file
  - `gaurav-avatar`
- Claude's global skill `master-video-studio` (`~/.claude/skills`): file-based cuts, loudness, and the technical QA
  gate (`visual_qa.py`) used by `video-review`.
- Tools in `scripts/creator/`:
  - `script-check.mjs`: checks a script file (`## title` + numbered lines) for AI-sounding formulas, rhythm and unfinished lines
  - `inspect.mjs`: first look at footage on Kaggle (people in frame, private screens); 1 frame a second, verdicts FLAGGED / NEEDS-REVIEW / NO-FLAGS-IN-SAMPLED-FRAMES
  - `transcribe.mjs`: Whisper large-v3 on Kaggle
  - `words.mjs`: romanised transcript on the cut clock
  - `cut-take.mjs`
  - `review.mjs`: 1-fps sheet, whole-face edge-energy alarm vs the source, captions (diagnostics only)
  - `app-api.mjs`
  - `page-bands.cjs`: real web pages as card-shaped clips, highlights on the spoken words
  - `kaggle-cleanup.mjs`: deletes and checks a job's private dataset and notebook (cleanup receipts)
  - `twin/`: the avatar pipeline: `run-kaggle.mjs` (+ `runner-lib.mjs`), `kernel.py`, `voice.py` (+ `voice_rules.py`), `lipsync_driver.py`, `lipfix.py`, `handfix.py`, `lipcheck.py`, `check-references.mjs`, `survey/`, `examples/`

## Editing defaults
Implemented in `src/media/`.
- **Full-screen editor & Edit room** (`#/videos/<id>/edit`, since 28 Oct, migration 27; Nov R5 updates):
  - Seven steps: `Cut`, `Captions`, `Hook`, `Sounds`, `Cover`, `Export`, `Effects` (`src/moves/` 16 motion modules).
  - Every edit is a draft command (autosave, undo/redo, Changes log + optional Suggest edits when enabled in Settings → AI).
  - Apply = one new version + render (or use section Range preview first); restore = a new version from an old one.
  - Gestures never render. `docs/EDITOR-155-IMPLEMENTATION.md`.
- **Pop-ups.** Word-timed (`beats.js`), placed above the head as measured from the matte (`silhouette.js`).
- **Opening title.** Set behind the head for at most 5 s, so the last line must stay readable.
- **Punch-in zooms.** On new points and jump cuts (`split.js` `punchBoundaries`), never more often than every 1.4 s. 12 %, centred on the face (`jumpZoom`).
- **Screen recordings.** Auto-zoom on taps (`autozoom.js`), with a blurred fill instead of bars. A clip made in the card's own shape is shown whole (`isFramedFor`).
- **Checklists.** Pop-up checklist lines shrink to fit the width (`beats.js`).
- **Black bars.** A phone-as-webcam recording is auto-cropped (`active-area.js`); advise recording in the phone camera app instead.
- **Sound.** A soft pop on each pop-up, a whoosh on cards and split points, music ducked when used.
- **His takes, line by line** (`src/edit/`, `src/content/story-plan.js`; docs/EDIT-V2.md Phase 2). Each script line from its best telling, cut on his voice: a slip, a hesitation and a long pause go (face: over 0.8 s kept 0.3 s; B-roll: over 0.36 s kept 0.22 s), his last word keeps its decay, the pause between pieces is his own room. A line in no take is never dropped without his OK (the story screen holds the join). Local only: no AI reads his takes there.
- **Clocks.** A phone starts a take's sound 0.12–0.15 s after its picture. Transcripts are on the file's clock (`clock: 'file'`); an older one is moved by `takeLook.offset` before any cut.

## Recording advice for the creator
- Use the phone's own camera app: portrait, 1080p, 30 fps (a fixed frame rate if the app offers it).
- Light from the front.
- If a clip-on mic is worn, check it is actually plugged in: the 7 Oct takes' audio looks like the phone's own mics.
- Send the file as a document, not as a WhatsApp video.
- Demos: screen-record slowly and pause after each tap.
