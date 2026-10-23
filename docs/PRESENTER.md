# You on screen — presenter, your voice, and the clip half

Added 2026-10-02. A video can show **you in the top half** and a **clip in the bottom half**
(stock footage, your screen recording, or the animated concept visual), with captions on the
line between them, timed to the words you actually say.

## Choose a presenter per video (Studio → Presenter & clips)

| Presenter | What you provide | Narration | AI label |
|---|---|---|---|
| Full-screen visuals | nothing | Kokoro voice, or your recording | AI-voice line if synthetic |
| **My photo** | one good photo (Setup → Presenter) | **record your voice** (Studio → Record voice) | none with your own voice |
| **My camera clip** | a phone video of you reading the script | the clip's own audio | none |
| **AI avatar clip** | a lip-synced clip made from your photo (see below) | your voice inside the clip | **always on**: on-screen "AI avatar" tag, YouTube "altered or synthetic content" ON, Instagram AI label ON, a line in both descriptions |

Set the default for new videos in Setup → Presenter. With *camera* or *avatar* as the default, each
new script waits ("Waiting for your camera clip") until you upload the clip for it — nothing fails.

### Photo tips
Front-facing, even light, plain background, head and shoulders, at least 1080 px wide. Drag the
"face centre" line to the middle of your face; the app keeps your face below the platform's top
buttons. A live waveform under the photo shows when you are speaking.

### Recording your voice (in the dashboard)
Studio → **Record voice** has two modes:

- **Talking points (recommended, sounds most natural):** one point at a time, large. Say it your
  way, as you would explain it to a friend, then press **Space** (or *Next point*) as you move on.
  Each press marks the scene change exactly. Numbers marked **say exactly** come from a source:
  say those as written (QC warns if a sourced number was not heard).
- **Full script:** the whole script as a teleprompter, read word for word.

Quiet room, mic 10–15 cm away. Small slips are fine: on-device speech recognition (Whisper, runs
on this PC, ~80 MB model) times every scene and caption word to what you said. If a whole line is
missing, QC tells you which scene was not heard.

### Camera clips
Phone upright (9:16), at eye level, light in front of you, read the script (open Record voice on
the laptop as a teleprompter). Upload the .mp4/.mov in Presenter & clips — the video re-renders
with your clip on top and its audio as the narration.

**Fix transcript** (beside each of your clips in Presenter & clips): the waveform and the words in
order. Click a word to hear it, double-click to correct it (a Hinglish word, a number, "nahi").
Saving keeps every word's time; when the video uses that clip, it is made again so the captions
follow.

### Studio background and colour

In **Presenter & clips**, choose **My camera clip** and the **Studio** background. The
**Studio colour profile** is saved per video and retained when its camera clip is uploaded.

| Profile | When to try it |
|---|---|
| **Neutral** (default) | Start here; it applies no creative contrast, saturation or sharpening grade. SDR colour conversion and background compositing still occur. |
| **Gentle contrast and detail** | A small contrast/saturation lift and mild sharpening. Compare skin and glasses against Neutral. |
| **Brighter and warmer** | A dim, cool-looking recording; inspect highlights before using it. |
| **Clear and match** | An optional haze correction inferred from raised dark levels, plus a studio tone/colour/lighting grade. It can affect genuine light shadows too; studio matching still changes the recording when no haze is detected. |

**Your own studio photo** (e.g. a bookshelf): upload it as the backdrop. It is softened like a
phone's depth of field, then brought to the light of the room you really recorded in: where it
meets you it gets the brightness and most of the colour of your wall (measured in a band around
you), a little less saturation and a fine moving grain, so the edge of the cut-out sits in it like
one picture. Only the photo changes; your own pixels stay as recorded, and the designed-studio
light match of *Clear and match* is not applied over a photo. Choose a photo with light similar to
your room: a dark photo behind a light wall was the 9 Oct halo problem.

Changing the profile or brand backdrop invalidates the studio cache. Render and watch the exact
new version before approving it. The compositor exports SDR Rec.709; HDR input needs an SDR
export first. A background cut-out cannot recover lost focus, remove glasses reflections or
recreate missing detail. Keep the actual recording for natural expressions and voice, and check
hair/hand edges and lip sync in the final master on a phone.

### Testing an AI avatar (decide after this test)
1. Record your voice for the video (Studio → Record voice).
2. In an avatar service's free trial (e.g. HeyGen Photo Avatar, D-ID, Hedra — free tiers are
   watermarked and limited; check each site's current terms), make a talking photo from **your**
   photo + that audio file.
3. Download the MP4 and upload it in Presenter & clips → *AI avatar clip*.
4. Compare it with the photo version. If the avatar is worth it, the integration can call the
   chosen service directly (paid, budget-gated); if not, keep photo/camera — they need no AI label
   and usually earn more trust.

Only use your own face and voice (or a person's with written consent). Never make an avatar of
anyone else.

## The clip half, per scene
- **Animated visual** (default): the scene's diagram/steps/prompt, re-laid-out for the half.
- **Stock clip**: free footage from Pexels (add a free key at pexels.com/api → Setup → Secrets).
  *Find stock…* searches with the scene's words; *Auto-pick* fills the hook and context scenes
  (explanations keep their diagrams, which carry the information). Clips download once; the
  descriptions credit "Stock video: Pexels (pexels.com) — videographer names". Stock is never
  allowed on a demo scene.
- **Screen recording**: your real demo, labelled "Real screen recording".
- **Real web page**: the page the point talks about, captured once, its lines highlighted as you
  say them, stamps and the source named; optionally a re-creation of text typed into its form and
  a button pressed (tagged "Re-creation"). See [PAGE-BROLL.md](PAGE-BROLL.md).
- **Motion card**: an animated card when there is no page to show — a big date, the rules with the
  one that was missing, a timeline, what AI can reach, the closing question — each part on a word
  you say. See [MOTION-CARDS.md](MOTION-CARDS.md).

## Layout
Presenter height 820 px of 1920 (Setup → Presenter), clip half below, one-line captions on the seam,
the progress bar runs along the seam, key clip content stays above the platform buttons. The cover
is your face plus the cover text.

In face-first videos the layout changes slide (0.4 s, eased), as in a hand edit: a split point's
clip half rises from the bottom while your frame moves up into the top window (back-to-back split
points stay split), and a full-screen page or AI clip rises over your face and slides down to leave.

An AI clip shorter than its point plays forward then back (no jump back to its first frame). Still
short, it is slowed (at most to 1.6× its length) or the forward-and-back clip loops seamlessly; it
is never sped up. Clips over 12 s keep the plain loop (playing backwards holds every frame in memory).

## Human-first: your voice, your face, your words (added 2026-10-02)

The aim is a video that is plainly *you*, edited the way a person edits, not generic AI output.
It works by being human, not by hiding AI: anything AI-made that is used is still labelled.

| What | Where | What it does |
|---|---|---|
| **Human-only** (on by default) | Setup → Review, phone & export | QC **fails** synthetic narration and AI avatar presenters. Labelled illustrative AI B-roll is currently permitted. This setting alone does not require a visible camera presenter or ban all generated visuals. Use real captured screens for teaching demonstrations. |
| **Talking points** | Studio → Record voice | You speak in your own words; markers time the scenes. |
| **Captions follow you** | Setup → Production → *Captions show: spoken* | Captions and the .srt/.vtt show exactly what you said (names and numbers spelled as in the script, sentence capitals fixed); subtitle cues break at sentence ends and commas, two lines at most. A caption that would flash by in under 0.8 s ("Theek hai?") joins its neighbour when the two fit; QC names one still faster than 21 characters a second (28 for your own measured speech). |
| **Key words coloured** | Setup → Production → *Colour the key words* | The script's pop-up words and every number show in the brand's warning colour inside the captions; the word being spoken still lights up in the accent colour. |
| **Jump cuts** | Setup → Production → *Jump cuts* (max pause 0.35 s) | Long pauses and "um/uh" are cut out, picture and sound together on the same 1/30 s grid (lip sync stays exact). The sound is cut sample-exactly on that grid and faded out and in over 12 ms at every cut, so a cut never clicks. Pauses are measured from the sound itself, because speech recognition tends to stretch the word next to a pause. Up to 80 kept segments per video (beyond that only the longest pauses are cut — a Short never gets close). |
| **Sound in step** | always | A phone recording whose sound has gaps in its timestamps gets them filled with silence (the recording, the takes' join and the sound sent for transcription), so the sound never runs ahead of the picture. |
| **Loudness** | always | The voice is set to −14 LUFS; then the finished mix (voice, music, effects, limiter) is measured as it will be published and corrected through the limiter when it is more than 0.5 LU off. |
| **Punch-in zoom** | Setup → Presenter → *Camera clips: punch in* | A slight zoom on every other point of a camera clip, like an editor would cut it. In a clip joined from your takes it also changes exactly where one take (or part) cuts to the next, so the zoom hides the jump. |
| **Auto punch-in** (off at first) | Setup → Production → *Auto punch-in* | Inside a still stretch over 4 s (no cut, card, pop-up or moving clip) your face also reframes, at a sentence start, at least 1.4 s from any other change and never under a full-screen card. It rides the punch-in zoom, so that must be on. |
| **Captions pop** | Setup → Production → *The spoken word pops*, *Max words per caption* | Two words per caption by default; the word being said grows to 108 % and settles in 80 ms, in the accent colour. |
| **Cold open** | Setup → Production → *Cold open* (auto); per video in Studio → Layout & media | A face-first video opens on a real clip from a later point for the hook's first sentence (1–3 s, never longer than the hook): your screen recording (its last seconds, where the result is), else a stock clip, in the clip half while you say the hook. Never an AI clip, a page or a motion card. The opening title comes in as your face comes back; a soft hit sounds at the first frame (with *Sound design* on). |
| **Sounds like a person** | QC (warning) | Flags stock AI phrases ("let's dive in", "game-changer", "unlock the potential", …) and anything on your Brand memory *Avoid* list, with a plainer alternative. AI drafts are also instructed to avoid them. |
| **Sourced numbers said correctly** | QC (warning) | When you speak freely, checks that each sourced number in a scene was actually said ("three point five" counts as 3.5). |

Without markers, if you spoke freely and the script cannot be matched, scenes are split at your
longest pauses between points; if nothing can be heard (e.g. the speech model is not downloaded
yet), timing falls back to word counts and QC asks you to check the captions by eye.
