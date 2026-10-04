# Platform review: what is strong, what is missing, what to build next

Reviewed on 4 October 2026, after the first two reels were made with it. Three independent
reviews went into this (creator workflow, engineering, security), plus what making the reels
showed in practice. Each point is marked **checked** (confirmed in the code or by running it)
or **estimate** (a judgement or projection).

## The short version

The platform is good at the part most tools get wrong: nothing reaches a post without a
version-bound approval, facts need sources, and your own face and voice stay yours. The render
pipeline now produces a clean face-first reel from a phone clip.

What holds the channel back today is not editing. It is, in this order:

1. **How the clip is recorded.** The 507 clip had a hazy lens, a bright wall behind you, a very
   quiet voice and a screen reflected in your glasses. The app repairs a lot of this now, but a
   clean take would look clearly better. (checked)
2. **Nothing comes back after posting.** Views and retention have to be typed or imported by
   hand, so the "learn what works" part of the app has no data yet. (checked)
3. **Hinglish is second-class.** Without an AI key the app cannot draft a Hinglish script; the
   idea bank, comment sorting and hype checks were written for English. (checked)
4. **Everything lives on one disk with no commit and no off-machine backup.** (checked)

## Do these first

| # | What | Why | Size |
|---|------|-----|------|
| 1 | Copy `data\backups` somewhere off this laptop (the code is on GitHub since 4 October: private repository `grvtech1/ai-social-manager`) | A dead disk today still loses every recording, script and setting | 10 minutes, yours: choose where |
| 2 | Done 4 October: the channel language is Hinglish | It was Hindi, which added a warning to every video | — |
| 3 | Record the Python reel, after wiping the lens and facing the light | It is the only step left for the second reel, and the cheapest quality gain there is | 10 minutes, yours |
| 4 | A quick "posted" form: paste the link, type views and average watch time at 24 h and 72 h | Without numbers, hook and topic choices stay guesses | half a day |
| 5 | A recording check before each take: lens haze, voice level, room noise, light on your face | Catches the 507 problems before you record, not after the render | 1 day |
| 6 | A batch recording session: one sitting, several scripts, a "redo this line" key | Three videos per sitting instead of one; less set-up time per video | 1–2 days |
| 7 | Connect one AI key (Setup → Secrets), after the secret-store fix made today | Unlocks Hinglish drafts, hook variants and the idea inbox | 10 minutes, yours |
| 8 | A terminal/code card with a monospace font, and screen-recording demos in the face layout | Tech content needs code on screen; today a command wraps in a text font | 1–2 days |
| 9 | Disk ceiling: cap the studio cache, expire old exports, check free space before a render | `data\` is already 1.9 GB after three days; backups copy every upload each time | half a day |
| 10 | Worker watchdog and log rotation | If the worker stops, the dashboard still says "running" and the crash log is overwritten on restart | half a day |

## Making videos

### Recording

- **Exists:** in-browser camera and voice recorder with a face guide, a near-lens teleprompter,
  "next point" markers, upload of phone clips. (checked)
- **Missing:**
  - No check of the picture or sound before you record: no level meter, no haze or light
    warning. From today, QC reports these after the render ("The recording itself"), which
    tells you what to change for the next take. A check before recording is still to build.
  - One video at a time. No queue of "scripts waiting for a recording", no redo key, no way to
    reuse a clip in another video.
  - No guidance on glasses reflections or eye line. Reading from a screen beside the lens
    shows; the teleprompter under the lens fixes it only if the script window sits at the top.
- **Why it matters:** picture and sound in the first second decide whether a viewer stays.

### Script and hook

- **Exists:** versioned scripts with three hook options, claims tied to sources, a hook check
  that understands Hinglish ("aap", "tum", "end mein", and from today "dekho kya hua"). (checked)
- **Missing:**
  - No Hinglish draft without an AI key: the template writer is English-only and the 30 saved
    ideas are in English. Today the Hinglish scripts were written by hand.
  - The three hooks are stored but only one can be rendered, and nothing records which hook
    was used on which post, so hooks cannot be compared.
  - Script length is not checked against your speaking pace. You speak about 2 words a second
    including pauses; a 110-word script is a 55-second video. A length estimate in the editor
    would have caught that before recording.

### Editing and render

- **Exists:** face-first layout with floating cards, studio background, jump cuts, voice
  clean-up, loudness to −14 LUFS, whoosh sounds, cover with your face. Added today: haze
  removal, a tighter cut-out edge against a bright wall, captions timed to each spoken
  sentence, an A/B/C quiz card. (checked)
- **Missing:**
  - No music. Setup has a switch and an asset field but no library or picker, so in practice
    every video is voice only. A quiet music bed also hides room noise.
  - No terminal or code card: commands are set in a text font and wrap badly.
  - No zoom or punch-in on jump cuts, and no B-roll suggestions per scene (the Veo prompt
    column exists but nothing proposes when a cutaway is worth it).
  - A cover is produced, but you cannot pick the frame or change the text size.

### Captions and language

- **Exists:** burned-in captions, SRT and VTT export. From today Hinglish captions follow the
  measured pauses (worst error on the real clip 0.22 s, down from 0.84 s). (checked)
- **Limits:** the on-device speech recogniser cannot write Hinglish, so captions show your
  script and you confirm by watching once. Letters read out one by one need to be scripted the
  way they are said ("A… B… ya C?"). (checked)

### Quality checks

- **Exists:** about 30 checks on facts, sources, disclosures, privacy of screenshots, audio,
  captions and the hook; every warning must be acknowledged before approval. (checked)
- **Missing:** the hype and "fake experience" word lists are English only, so "100% kaam
  karega" or "maine test kiya" in a Hinglish script passes unnoticed. Two hours of work. (checked)

## Publishing and growth

### Posting

- **Exists:** export package with captions, cover and a checklist; a weekly bundle with
  per-video upload steps; export-only by default. (checked)
- **Missing:** no pinned-comment draft, no suggested posting time from data (fixed times are
  used), no warning when several videos are posted on one day, no plain-text version of the
  script for other platforms.

### After posting

- **Exists:** analytics that compare series, hooks and lengths with honest statistics, an
  experiment plan that changes one thing a week. (checked)
- **Missing:** the data. Recording a post and importing its numbers are two separate manual
  flows. Nothing reminds you at 24 or 72 hours. No view of where viewers are or which language
  they use. Until a few posts have numbers, none of the learning runs.

### Comments

- **Exists:** comment inbox, reply drafts, "make a topic from this question", correction notes.
- **Fixed today:** Hinglish and Hindi comments are now sorted properly, so "ye galat hai" is
  flagged as a correction instead of landing in "other". (checked)
- **Missing:** a path from a viewer's question straight to a calendar slot.

### Planning

- **Exists:** 30-day calendar, content mix by series, weekly experiment rotation. (checked)
- **Missing:** a per-series view (how many episodes exist, what is next, which series has gone
  quiet), and a "produce this week" button; each slot is produced one at a time.

### First-time guidance

- **Missing:** a step-by-step path for the first video. State names such as `review_required`
  and words such as "pillar" appear without explanation. Buttons that need an AI key
  ("Hinglish version", "AI image") are shown without one and fail only after you fill the form.
  (checked)

## Security

No critical problem, and no real secret is stored yet. (checked)

- **Fixed today:** a saved secret would have been written into the Windows PowerShell event
  log in readable form, because the value was placed inside the script text. The value now
  travels as data, never as script, and a test proves it.
- **Fixed today:** a test server left running by an earlier audit, with a fixed session key,
  was stopped, and its folder is now ignored by git.
- **To do before connecting YouTube or Instagram:**
  - The path to the Piper voice program can be set through the dashboard, which means a stolen
    dashboard session could run any program. Read that path from a file instead.
  - The dashboard session key never changes and lasts a year. Make it new on every start.
- **Before pushing to GitHub:** `brand-kit\YOUTUBE_CHANNEL_PLAYBOOK.md` names your personal
  Google account; take that line out or keep the folder out of the repository. Use a private
  repository.
- **Sound as it is:** localhost-only server, session cookie plus CSRF and origin checks,
  encrypted secret store, upload type checks, and the approval gate, which is re-checked at
  the moment of export or publish.

## Engineering

- **One copy of everything.** No commit, no remote, backups on the same disk, and a restore
  that has never been tried. Backups also copy every upload each time, so ten backups hold ten
  copies of every recording. (checked)
- **Disk growth.** The studio cache, exports and interrupted renders are never cleaned up. At
  one camera video a day the 43 GB free could be gone in five to six weeks. (estimate)
- **Settings can reset silently.** If one stored setting ever fails validation, the app falls
  back to all defaults without a message, and the next Save makes that permanent. (checked)
- **The worker can stop without the dashboard noticing**, and each restart overwrites the log
  that would explain why. (checked)
- **`render.js` is over 800 lines** and is edited by more than one AI agent. Split it by stage
  (audio, scene plan, compose, captions, final mix), after a git baseline exists. About two days.
- **Tests:** 160 pass, including real renders, but there is no fast subset, no browser test,
  and backup/restore and the auto-approve rule have no test. (checked)
- **Sound as it is:** the job queue, the publish and reconciliation path, database migrations,
  error messages with hints, and running the models in separate processes.

## What changed on 4 October

- Captions and card reveals follow each spoken sentence, measured from your pauses.
- "Clear and match" colour profile: haze removed, then your contrast, colour and light matched to
  the studio (deep blacks, cool shadows, warm lamp side, the room blended into your outline,
  sharpening and a fine grain), and a tighter cut-out edge when the room is brighter than you.
- QC reports what limited the recording and what to change for the next take.
- Quiz card with A/B/C, caption chunks that never split across sentences, no false
  "no speech heard" warning for Hinglish.
- Hinglish comment sorting.
- Secret store no longer exposes values to the PowerShell event log.
- First git commit and a private GitHub repository; text files stay LF.
- Studio cache: the key now covers the edge finish, a cached clip works without the model, and
  the folder is capped at 1.5 GB (a point raised by the separate audit, `PLATFORM-AUDIT-2026-10-04.md`).
- Two guarantees from that audit that had no test now have one: HDR clips are refused, and
  rescheduling keeps the calendar on the India date.
- Cloud rendering on a free Kaggle GPU (Setup → Cloud rendering, guide in `docs/CLOUD.md`).
  Recordings made in one sitting go up as one private batch, render with the app's own code, come
  back through local checks (checksum, length, voice, rights from this PC's records) and wait for
  your review. If Kaggle fails, they render on this PC. Reviewed for correctness and security;
  the fixes from both reviews are in. First live run the same day: the quiz reel rendered on a
  Tesla T4 in 5.5 minutes (10 on this PC), indistinguishable from the laptop render. The first
  attempt hit a licence name Kaggle's API refuses, fell back to this PC as designed, and was fixed.
