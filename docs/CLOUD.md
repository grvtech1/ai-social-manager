# Cloud rendering on Kaggle (free GPU)

The app can render on a free Kaggle machine instead of this PC. You record and review here as
always; only the render runs on Kaggle, and the finished video comes back for QC and your approval.

## What you get

- Free: 30 GPU hours a week. One reel takes about 10 minutes, so a month of daily videos uses
  about 5 hours.
- The laptop stays free while Kaggle renders. Several recordings made in one sitting go up as one
  batch.
- If Kaggle fails or takes too long, the video is rendered on this PC instead (Setup → Cloud
  rendering → "If Kaggle fails, render on this PC instead", on by default).

The render code is the same: the app packs its own code with each batch, so a cloud render matches
a laptop render. Only the cut-out of you from the room uses the GPU; the rest runs on Kaggle's
processor.

Measured on 4 October 2026, with the 28-second studio quiz reel on a Tesla T4:

| | This PC | Kaggle |
|---|---|---|
| Render | about 10 min | 5.5 min |
| Kaggle setup (Node, FFmpeg, packages, GPU) | — | 35 s |
| Request to finished video, including the 5-minute batch delay | — | 14 min |
| Difference between the two videos | — | SSIM 0.978, PSNR 43 dB: the same to the eye, same cut-out edge |
| Loudness | −13.1 LUFS | −13.1 LUFS |

## Better than the laptop: what the GPU adds

These run only in cloud renders. A render that falls back to this PC uses the standard tools.
Each was compared with the current tool on the quiz clip before it was switched on.

| Upgrade | What it does | Measured on the quiz clip |
|---|---|---|
| Full-resolution cut-out (RobustVideoMatting, `src/media/matte-rvm.py`) | Cuts you out at the clip's own size and 30 fps, steady from frame to frame | The standard cut-out kept the bedsheet and a pale halo; at full resolution both were gone, with crisp hair. 28 frames/s on a T4. |
| AI voice clean-up (ClearVoice MossFormer2, `src/cloud/voice-ai.py`) | Removes room noise from your own recordings before the usual clean-up. It does not regenerate or change your voice. | Noise in the pauses: −50 dB (classic chain) → −84 dB. Chosen by ear (Setup → Cloud rendering → AI voice clean-up). |

The voice step runs in its own Python environment (ClearVoice needs older NumPy than the cut-out),
re-aligns the cleaned voice to the original to the sample so lip sync holds, and keeps the
original if the speech comes out much quieter. Each render records whether it was applied.

## One-time setup (about 10 minutes)

1. kaggle.com → Settings → **Phone verification**. Kaggle gives GPUs and internet access to
   verified accounts only.
2. kaggle.com → Settings → **API Tokens** → **Generate New Token**. The token is shown once.
3. In the app: **Setup → Secrets → Kaggle API token**, paste it and Save. It is encrypted with
   Windows DPAPI like your other keys. Never paste it into a chat.
4. **Setup → Cloud rendering**: tick "Render on a free Kaggle GPU instead of this PC" and Save.
5. Press **Check Kaggle connection**. It should say "Connected to Kaggle as <your username>".

## What happens to a render

1. A render request (a new recording, an edit, or the Render button) joins the batch being
   collected. After the batch delay (5 minutes by default) the batch is packed.
2. The job file is uploaded to your Kaggle account as a **private** dataset. It holds:
   - your recordings and the other files the video uses;
   - the script version;
   - the render settings only (AI, research, publishing, phone, backup and program-path
     settings are left out);
   - the app's code files.

   Your files go up under neutral names (`ast_….wav`, not your original file names). Your
   presenter photo goes up only for a photo video. The job file never contains your secrets,
   your database or other videos.
3. A **private** Kaggle notebook (named `asm render <id>`, unique to this install) installs:
   - Node.js, at a pinned version with a pinned checksum;
   - the app's packages, exactly as in `package-lock.json`, with no install scripts run;
   - the GPU add-on of the model runtime, with a pinned checksum;
   - FFmpeg, from a release-branch build.

   It then renders every video in the batch on a T4 GPU and saves the results.
4. The app checks every minute. When the run finishes it downloads the results and checks them:
   - only the expected file names are accepted, and only from public https addresses;
   - every file has a size limit;
   - the results must come from this batch and from the code this PC sent;
   - the video must match its checksum;
   - its length and format are measured again on this PC;
   - the voice must be the one this video uses;
   - rights, licences and privacy ticks are taken from this PC's records, never from the cloud.

   It then files each video like a laptop render and starts the quality checks.
5. The job file and the notebook are deleted from Kaggle. The run log is kept on this PC in
   `data\cloud\<batch>\run.log`.

A video rendered in the cloud always waits for your review. Auto-publish rules never approve it,
because this PC cannot re-check everything the cloud reports (for example the caption timing).

Progress shows in **Setup → Cloud rendering → Recent cloud batches** and in Operations → Jobs
(`cloud.dispatch`, `cloud.poll`).

A metadata-only edit (title, description) never goes to the cloud. It reuses the last render on
this PC, as before.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| Kaggle machine | NvidiaTeslaT4 | "GPU T4 x2". `none` renders on Kaggle's processor only and uses no GPU hours |
| Batch delay | 5 min | How long to wait for more recordings before uploading |
| Give up after | 180 min | After this, the batch fails and (by default) renders on this PC |
| Render here if Kaggle fails | on | Keeps the daily video on time |
| Keep on Kaggle | off | On = leave the job file and notebook on Kaggle (useful for debugging) |

## When something goes wrong

| You see | Do this |
|---|---|
| "Kaggle refused the request" | The token is wrong or expired: generate a new one and save it in Secrets |
| "No Kaggle API token is saved" | Setup → Secrets → Kaggle API token |
| The batch fails at "the Kaggle run stopped" | Read `data\cloud\<batch>\run.log`; the video was rendered on this PC if the fallback is on |
| "took longer than 180 minutes" | Kaggle was busy or out of GPU hours: try `none` (processor only) or wait for the weekly reset |

## Limits

- One batch runs on Kaggle at a time, with up to 12 videos per batch.
- Kaggle's terms apply to what is uploaded. Everything is private to your account and deleted
  after each batch.
- Speech timing (Whisper) runs on Kaggle's processor, exactly as on this PC.
