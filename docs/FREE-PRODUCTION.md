# Free production on this laptop

Reviewed against upstream sources on 26 October 2026. Budget: ₹0; Intel i5, 8 GB RAM, no NVIDIA GPU.

The Breach story recut was rejected by the creator, including the visuals and overall feel. It remains rejected. A clean encode, a motion effect, a completed GPU run and valid word timestamps do not establish that a video is interesting. These integrations provide useful production tools; they do not promise views or make the rejected video approved.

## What is implemented

| Tool | App use | Runtime and limitation | Licence / source |
| --- | --- | --- | --- |
| Ollama native local API | Scripts, ideas, research extraction, and AI Edit storyboard/chat planning | Existing installed text models only, up to 3 GiB; CPU; 2 threads by default; at most 8192 context tokens and 3072 output tokens. Short drafts work better than a large research packet. No automatic cloud fallback. | [Ollama, MIT](https://github.com/ollama/ollama/blob/main/LICENSE); model licences are separate. |
| Qwen3.5 small models, optional | Suggested local planning model, selected from installed tags rather than a hard-coded model name | A 2B model is a candidate to evaluate, not a proven Hinglish writer on this PC. The current default `qwen3.5:2b` package is about 2.7–3.1 GB; explicit quantized tags vary. The 0.8B model uses less storage but is more limited. Actual CPU speed and script quality need measurement. | [Qwen model card, Apache-2.0](https://huggingface.co/Qwen/Qwen3.5-2B); [current Ollama tags and sizes](https://ollama.com/library/qwen3.5/tags). |
| faster-whisper + multilingual small model, optional | Word timestamps for recorded narration and AI Edit takes; existing romanisation and line cutting then use them | Offline CPU int8, two threads, one worker; no VAD model fetch; no changes to the input clock. Model files are about 486 MB, plus Python packages. It may mishear Hindi/English switches and names. Listen and correct the transcript before joining. | [faster-whisper, MIT](https://github.com/SYSTRAN/faster-whisper); [converted Whisper small, MIT](https://huggingface.co/Systran/faster-whisper-small). |
| Existing FFmpeg renderer | Cuts, readable source highlights, captions, motion graphics, loudness and audio cleanup | Local CPU. It cannot turn an unrelated shot or an uninteresting story into meaningful footage. | [FFmpeg licence varies with the build](https://ffmpeg.org/legal.html); the installed build is used unchanged. |
| Wan2.2 TI2V-5B through the existing WanGP/Kaggle pipeline | Optional literal, labelled AI cutaway clips, available in AI clips and the full-AI flow | Experimental, capped to 480p. Historical T4 offload test: 81 frames / 24 fps = 3.375 s, 909 s runtime including load. Conservative app estimate: about 25 min per 5 s plus setup. No new cloud run has been made. | [Wan2.2, Apache-2.0](https://github.com/Wan-Video/Wan2.2/blob/main/LICENSE.txt); the historical pipeline uses the DeepBeepMeep converted checkpoint. |

No npm dependency was added. Optional tools and model weights are **not installed by this change**. The app never runs a pull, pip install, model downloader or shell command from a dashboard request.

## Use the local AI after installation is approved

1. Install the official Ollama Windows runtime and one explicitly chosen small model. Record the exact runtime version, model tag/digest, download size and model licence in the installation receipt. A newer model name is not a quality test.
2. Disable cloud features in Ollama with `OLLAMA_NO_CLOUD=1` or `disable_ollama_cloud: true` in its server configuration, then restart Ollama. See [the official offline FAQ](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features).
3. Open **Setup → AI → Local AI (Ollama)**. Refresh the installed model list, select the local model and save it as the main AI when desired. The normal Gemini/OpenRouter per-task choices do not override an explicitly local main AI.
4. For local editing while keeping a different main AI, first save the local model, restore the preferred main AI, then choose **Studio → AI Edit → AI for the storyboard → Local AI**. The local model setting remains available independently.
5. The default address is `http://127.0.0.1:11434`. Only literal loopback origins are accepted; redirects are refused. The app checks installed tags and local model metadata before sending a prompt, rejects cloud aliases, validates structured output and records ₹0 in the cost ledger.
6. Overlong requests fail clearly rather than silently dropping source text. Local storyboard planning can fall back to the app's deterministic rules, with that failure shown in the job; it never sends the task to a cloud AI in local mode. New generated claims still pass the existing source checks.

Inference uses Ollama's [JSON-schema output](https://docs.ollama.com/api/chat), disables thinking for these bounded tasks, and asks Ollama to unload the model after each completed request. The runtime should also be configured for one concurrent model/request on this laptop. A CPU timeout does not prove a prompt is bad; shorten the task or use a smaller model.

## Use offline speech after installation is approved

Create a **separate** Python environment for faster-whisper, rather than altering the existing MediaPipe/cover environment. Download the multilingual small model from the upstream Systran repository at a pinned revision. Avoid English-only `small.en` or English-only distillation for Hinglish.

Merge these two keys into `data/local-tools.json` on the laptop, preserving the file's other keys:

```json
{
  "fasterWhisperPython": "C:\\path\\to\\offline-asr\\Scripts\\python.exe",
  "fasterWhisperModelDir": "C:\\path\\to\\models\\faster-whisper-small"
}
```

The model directory must contain `model.bin`, `config.json`, `tokenizer.json`, and `vocabulary.txt` or `vocabulary.json`. Executable/model paths cannot be set over HTTP. Readiness checks inspect files and package availability, without loading the model. They are not an inference test.

Select **Setup → Presenter → Timing for your recordings → faster-whisper**, then Save. This choice also routes AI Edit **takes** to the local recognizer even when Kaggle is enabled. Parts marked excluded are silenced with the existing file-clock-preserving extraction. Saved take transcripts are romanised, carry the actual recognizer provenance and keep the file clock. An explicit retry replaces a transcript only when a valid result is available. Missing recognition stays visible; captions may fall back to estimated timing and still need manual review.

The worker sets Hugging Face offline mode, passes an absolute local model directory and `local_files_only=True`, uses CPU int8 and disables VAD. Speech recognition does not upload audio. Stop/cancel and timeout use the existing job-aware child-process lifecycle. The model process exits after a task.

Cloud **rendering** is a separate setting: if enabled, that workflow still uploads the video/media required to render on Kaggle. Before packing a cloud render, the selected offline recognizer runs on this laptop and saves the transcript, so the cloud renderer can reuse it without the local Python environment or speech-service keys. Normalized narration keeps its audio clock; take extraction keeps the original file clock. Choosing offline speech does not turn off independently enabled cloud rendering.

**Setup → AI → Free production tools on this PC** shows readiness. The same read-only check is available with:

```powershell
node scripts/creator/check-free-production.mjs
```

## Realistic visuals and the remaining creative gap

The existing app already has Kaggle AI-clip adapters, IndicF5 voice cloning, page capture, screen recording and motion cards. Adding another adapter does not supply a good shot. Start each point from what the viewer should see and learn:

- Hook: a concrete incident, visible consequence or useful result; the terminology follows it.
- Mechanism: an actual safe screen demonstration, a readable comparison or a short literal illustration. A made-up browser animation is labelled illustrative, not presented as evidence of an attack.
- Proof: the relevant source line, result or data appears early and is readable on a phone.
- Payoff: one action or reusable example the viewer can apply, with the result visible.

AI Edit now shows estimated planning notes for three or more consecutive graphic/quote cards, graphics that mostly repeat the narration, excessive reading load, demos without real screens, and missing/late real source pages in faceless explainers. These are prompts to review the selected shots, not automatic quality scores or approval gates. They inspect the saved plan, not rendered pixels; a page screenshot alone does not guarantee realism or engagement.

The app's catalog still primarily chooses pages, quotes and cards. A stronger production workflow needs deliberate real footage/screen actions per scene, asset selection, consistent light-theme art direction, natural delivery and a short opening trial judged by the creator before another full remake. These remain creative work, not solved by this integration. No new Breach render is presented as improved or accepted here.

## GPU video models: what is practical

- **Existing LTX-2.5 adapter:** keep available for a small number of literal, labelled cutaways after a bounded private Kaggle authorization. The current upstream weights use the [LTX-2.x Community License](https://huggingface.co/Lightricks/LTX-2.5), free for qualifying use below its revenue threshold. Describe it as open weights, not unconditionally open source. Existing adapter measurements are historical evidence from this project, not fresh benchmarks of current weights.
- **Wan2.2 TI2V-5B:** the [official single-GPU recipe requires at least 24 GB VRAM](https://github.com/Wan-Video/Wan2.2#run-text-image-to-video-generation). This laptop has no NVIDIA GPU, and a single 16 GB T4 does not meet that recipe. However, this project's saved 20 October WanGP profile-4 experiment already produced a 480×832, 81-frame / 24-fps clip on T4 in 909 s with offloading. Evidence: `AI-PopUp-work/rechecks/ltx-spike/run-1/results.json` and `wan22_5b_480p.mp4`; the dimensions, frame count and duration were independently probed again on 26 October. The new `wan` option reuses that pinned WanGP model `ti2v_2_2`, caps requested sizes to 480p and keeps the default LTX engine unchanged. Other aspect ratios and a new story's realism still need a fresh shot test. A historical spike is not production quality approval. Each new private run/download still needs bounded consent.
- **Blender, ComfyUI and larger vision/video models:** possible later tools, not installed as part of this change. Blender is useful when a shot genuinely requires authored 3D; ComfyUI is an orchestration UI, not a free GPU. Adding either without a specific shot and a memory-tested workflow would increase setup work rather than finish this video.

## Installation consent and validation

Per `AGENTS.md`, every new download/dependency/model, cloud run or media upload needs one bounded authorization stating source/licence, bytes, time/cost and retention. Local code and mocked tests need no such download permission.

Activation is therefore a separate step: approve a named runtime/model bundle; check free disk and package manifests first; install in new dedicated folders; preserve existing environments; disable cloud; run one small local structured task and transcribe a short existing audio sample; measure wall time/RAM; compare the heard words and clock; record failures and cleanup. Keep approved installed models for reuse and delete only this operation's incomplete download files if safe. No media leaves the PC and nothing is published.

Before production use, verify the **actual selected model** on a short sourced Hinglish script and the **actual recognizer** on the creator's speech. The current mocked regression tests prove integration behavior, not that these new weights improve the creator's output.

## Verification record, 27 October 2026

Full `npm test` returned exit 0. The completed media suite took over an hour on this run. Final focused checks additionally cover local-only AI and settings, offline speech/takes and pre-render transcription, Wan's mocked dispatch/import contract, visual notes and truthful data-flow rows. The eight-gate ledger is complete; the restarted live UI/API check reported no page errors and no settings mutations.

The creator explicitly answered **“Abhi downloads mat karo.”** No new model/dependency download, installation, private GPU run or media upload was performed. Ollama and faster-whisper weights remain uninstalled and their actual performance/recognition quality is unverified. The experimental Wan option has historical feasibility evidence and mocked integration tests, not a newly approved production shot. The rejected Breach video remains rejected.
