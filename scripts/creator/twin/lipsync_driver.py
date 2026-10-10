# Lip-sync a list of (face clip, voice clip) jobs with LatentSync 1.6 (512 px), one GPU, models
# loaded once. Run from a work dir that links configs/, checkpoints/ and latentsync/ of the repo.
#   python lipsync_driver.py <jobs.json> <outdir> <report.json>
# Changes against the stock inference, for a crisp face:
#   - fp16 on a T4 (the repo only picks fp16 above compute capability 7, and fp32 does not fit);
#   - VAE slicing, so 16 frames at 512 px decode within 15 GB;
#   - the clip is read as is (already 25 fps), with no extra re-encode;
#   - only the mouth and jaw are pasted back (the mask the model filled, feathered just outside
#     its edge): eyes, brows, glasses and skin above stay the untouched original pixels;
#   - frames are written once at CRF 12.
import json
import os
import sys
import time

sys.path.insert(0, '/tmp/LatentSync')
import cv2  # noqa: E402
import imageio  # noqa: E402
import kornia  # noqa: E402
import numpy as np  # noqa: E402
import torch  # noqa: E402
from accelerate.utils import set_seed  # noqa: E402
from DeepCache import DeepCacheSDHelper  # noqa: E402
from diffusers import AutoencoderKL, DDIMScheduler  # noqa: E402
from einops import rearrange  # noqa: E402
from omegaconf import OmegaConf  # noqa: E402

from latentsync.models.unet import UNet3DConditionModel  # noqa: E402
from latentsync.pipelines import lipsync_pipeline as lp  # noqa: E402
from latentsync.utils import affine_transform as at  # noqa: E402
from latentsync.utils import util  # noqa: E402
from latentsync.whisper.audio2feature import Audio2Feature  # noqa: E402

jobs, out_dir, report_path = json.load(open(sys.argv[1])), sys.argv[2], sys.argv[3]
WRITTEN = {}

lp.read_video = lambda path, use_decord=False: util.read_video(path, change_fps=False, use_decord=False)


def write_video(path, frames, fps):
    WRITTEN['frames'] = frames
    with imageio.get_writer(path, fps=fps, codec='libx264', macro_block_size=None, ffmpeg_params=['-crf', '12', '-preset', 'slow', '-pix_fmt', 'yuv420p'], ffmpeg_log_level='error') as w:
        for f in frames:
            w.append_data(f)


lp.write_video = write_video


class _Sub:
    # The stock step muxes audio by re-encoding at CRF 18; the video stream is copied instead.
    @staticmethod
    def run(command, shell=True, **kw):
        import subprocess
        return subprocess.run(command.replace('-c:v libx264 -crf 18', '-c:v copy'), shell=shell, **kw)


lp.subprocess = _Sub
GEN = {}
DETAIL = {}  # smoothed over frames, so the restored texture never flickers
# Stage evidence for a job with "stages": true (short proofs only): the same generation saved at
# each step, so a mouth defect can be traced to the stage that makes it:
#   -stage-orig512 = his real face, aligned as the model sees it
#   -stage-gen512  = the generated face before the inverse warp (raw model output)
#   -stage-noenh   = the generated mouth pasted back WITHOUT match_detail (no unsharp, no grain)
#   <name>.mp4     = the normal output (with match_detail)
STAGE = {}


def match_detail(g, o, m):
    # The model's mouth and jaw come out cleaner than a phone camera sees skin and beard. Bring the
    # fine texture back up to the original's level in the same region (light unsharp), then add the
    # rest as fresh camera grain, mostly in brightness, as a phone sensor makes it.
    core = (m > 0.95).float()
    n = core.sum() * 3
    if n < 300:
        return g

    def hp(x):
        return x - kornia.filters.gaussian_blur2d(x[None], (9, 9), (2.0, 2.0))[0]

    hg, ho = hp(g), hp(o)
    eg = float((hg.pow(2) * core).sum() / n)
    eo = float((ho.pow(2) * core).sum() / n)
    a = min(max((eo / max(eg, 1e-3)) ** 0.5 - 1, 0.0), 0.6)
    s = min(max(eo - eg * (1 + a) ** 2, 0.0) ** 0.5, 4.0)
    a = DETAIL['a'] = 0.85 * DETAIL.get('a', a) + 0.15 * a
    s = DETAIL['s'] = 0.85 * DETAIL.get('s', s) + 0.15 * s
    g = g + a * hg
    if s > 0.3:
        grain = torch.randn_like(g[:1]) * 0.9 + torch.randn_like(g) * 0.35
        grain = kornia.filters.gaussian_blur2d(grain[None], (3, 3), (0.6, 0.6))[0] * 1.6
        g = g + grain * s
    return g.clamp(0, 255)


def mouth_only_restore(self, input_img, face, affine_matrix):
    h, w, _ = input_img.shape
    if isinstance(affine_matrix, np.ndarray):
        affine_matrix = torch.from_numpy(affine_matrix).to(device=self.device, dtype=self.dtype).unsqueeze(0)
    inv = kornia.geometry.transform.invert_affine_transform(affine_matrix)
    fh, fw = face.shape[-2:]
    if (fh, fw) not in GEN:
        keep = cv2.imread('latentsync/utils/mask.png', cv2.IMREAD_GRAYSCALE).astype(np.float32) / 255.0
        gen = (cv2.resize(keep, (fw, fh), interpolation=cv2.INTER_LINEAR) < 0.5).astype(np.float32)
        grow = int(round(fh * 0.02)) | 1
        gen = cv2.dilate(gen, np.ones((grow, grow), np.uint8))
        gen = cv2.GaussianBlur(gen, (0, 0), fh * 0.01)
        GEN[(fh, fw)] = torch.from_numpy(gen).to(self.device, self.dtype)[None, None]
    face = face.to(device=self.device, dtype=self.dtype).unsqueeze(0)
    inv_face = kornia.geometry.transform.warp_affine(face, inv, (h, w), mode='bilinear', padding_mode='fill', fill_value=self.fill_value).squeeze(0)
    inv_face = (inv_face / 2 + 0.5).clamp(0, 1) * 255
    inv_mask = kornia.geometry.transform.warp_affine(GEN[(fh, fw)], inv, (h, w), mode='bilinear', padding_mode='zeros').squeeze(0)
    img = rearrange(torch.from_numpy(input_img).to(device=self.device, dtype=self.dtype), 'h w c -> c h w')
    if STAGE:
        to8 = lambda t: rearrange(t.float().round().clamp(0, 255), 'c h w -> h w c').to(torch.uint8).cpu().numpy()
        STAGE['gen512'].append_data(to8((face[0] / 2 + 0.5).clamp(0, 1) * 255))
        STAGE['orig512'].append_data(to8(kornia.geometry.transform.warp_affine(img[None].float(), affine_matrix.float(), (fh, fw), mode='bilinear')[0]))
        STAGE['noenh'].append_data(to8(inv_mask * inv_face + (1 - inv_mask) * img))
    ys, xs = torch.nonzero(inv_mask[0] > 0.01, as_tuple=True)
    if len(ys):
        y0, y1, x0, x1 = int(ys.min()), int(ys.max()) + 1, int(xs.min()), int(xs.max()) + 1
        inv_face = inv_face.clone()
        inv_face[:, y0:y1, x0:x1] = match_detail(inv_face[:, y0:y1, x0:x1].float(), img[:, y0:y1, x0:x1].float(), inv_mask[:, y0:y1, x0:x1].float()).to(inv_face.dtype)
        DETAIL.setdefault('log', []).append((round(DETAIL['a'], 3), round(DETAIL['s'], 2)) if 'a' in DETAIL else None)
    mixed = inv_mask * inv_face + (1 - inv_mask) * img
    return rearrange(mixed.round().clamp(0, 255), 'c h w -> h w c').to(torch.uint8).cpu().numpy()


at.AlignRestore.restore_img = mouth_only_restore

# A face the detector misses for a frame or two (a head turn, a hand, motion blur) used to fail the
# whole scene ("Face not detected"), losing every other scene's work with it. Such a frame now
# takes the face points of the nearest frame that has them (its OWN pixels are still cropped and
# pasted back at that spot); the filled frames are listed in the report for review.
MISSED = []


def nearest_fill(marks):
    """(filled marks, missed indices): a None takes the nearest earlier-or-later detected frame."""
    good = [i for i, m in enumerate(marks) if m is not None]
    if not good:
        raise RuntimeError('Face not detected in any frame')
    missed = [i for i, m in enumerate(marks) if m is None]
    return [m if m is not None else marks[min(good, key=lambda g: (abs(g - i), g))] for i, m in enumerate(marks)], missed


def robust_affine_transform_video(self, video_frames):
    ip = self.image_processor
    marks = []
    for frame in video_frames:
        bbox, lm = ip.face_detector(frame)
        # The stock affine_transform's three points: brow centres and nose centre.
        marks.append(None if bbox is None else np.round([np.mean(lm[[43, 48, 49, 51, 50]], axis=0), np.mean(lm[101:106], axis=0), np.mean(lm[[74, 77, 83, 86]], axis=0)]))
    marks, missed = nearest_fill(marks)
    MISSED.extend(missed)
    faces, boxes, mats = [], [], []
    for frame, m in zip(video_frames, marks):
        face, mat = ip.restorer.align_warp_face(frame.copy(), landmarks3=m, smooth=True)
        boxes.append([0, 0, face.shape[1], face.shape[0]])
        face = cv2.resize(face, (ip.resolution, ip.resolution), interpolation=cv2.INTER_LANCZOS4)
        faces.append(rearrange(torch.from_numpy(face), 'h w c -> c h w'))
        mats.append(mat)
    return torch.stack(faces), boxes, mats


lp.LipsyncPipeline.affine_transform_video = robust_affine_transform_video

config = OmegaConf.load('configs/unet/stage2_512.yaml')
dtype = torch.float16
audio_encoder = Audio2Feature(model_path='checkpoints/whisper/tiny.pt', device='cuda', num_frames=config.data.num_frames, audio_feat_length=config.data.audio_feat_length)
vae = AutoencoderKL.from_pretrained('stabilityai/sd-vae-ft-mse', torch_dtype=dtype, revision=os.environ.get('ASM_VAE_REVISION') or None)
vae.config.scaling_factor = 0.18215
vae.config.shift_factor = 0
unet, _ = UNet3DConditionModel.from_pretrained(OmegaConf.to_container(config.model), 'checkpoints/latentsync_unet.pt', device='cpu')
pipe = lp.LipsyncPipeline(vae=vae, audio_encoder=audio_encoder, unet=unet.to(dtype=dtype), scheduler=DDIMScheduler.from_pretrained('configs')).to('cuda')
pipe.enable_vae_slicing()
helper = DeepCacheSDHelper(pipe=pipe)
helper.set_params(cache_interval=3, cache_branch_id=0)
# DeepCache reuses UNet features across steps (about 2x faster); a job may switch it off to test
# whether the reuse softens or smears the mouth.
USE_DEEPCACHE = all(j.get('deepcache', True) for j in jobs)
if USE_DEEPCACHE:
    helper.enable()

report = []
for job in jobs:
    set_seed(1247)
    DETAIL.clear()
    MISSED.clear()
    t0 = time.time()
    entry = {'name': job['name'], 'frames': job['frames']}
    if job.get('stages'):
        for kind in ['gen512', 'orig512', 'noenh']:
            STAGE[kind] = imageio.get_writer(f"{out_dir}/{job['name']}-stage-{kind}.mp4", fps=25, codec='libx264', macro_block_size=None, ffmpeg_params=['-crf', '12', '-preset', 'slow', '-pix_fmt', 'yuv420p'], ffmpeg_log_level='error')
    try:
        pipe(video_path=job['video'], audio_path=job['audio'], video_out_path=f"{out_dir}/{job['name']}-mux.mp4",
             num_frames=config.data.num_frames, num_inference_steps=job.get('steps', 20), guidance_scale=job.get('guidance', 1.5),
             weight_dtype=dtype, width=config.data.resolution, height=config.data.resolution,
             mask_image_path=config.data.mask_image_path, temp_dir=f"temp-{job['name']}")
        import shutil
        shutil.copy(f"temp-{job['name']}/video.mp4", f"{out_dir}/{job['name']}.mp4")
        entry['made'] = int(len(WRITTEN.get('frames', [])))
        if MISSED:  # frames whose face points came from a neighbour: check them in review
            entry['facesFilled'] = {'count': len(MISSED), 'frames': MISSED[:60]}
    except Exception as e:  # one failed scene must not lose the others
        import traceback
        traceback.print_exc()
        entry['error'] = f'{type(e).__name__}: {e}'[:800]
    finally:
        for w in STAGE.values():
            w.close()
        if STAGE:
            entry['stages'] = sorted(STAGE)
        STAGE.clear()
    entry['seconds'] = round(time.time() - t0, 1)
    entry['secondsPerVideoSecond'] = round(entry['seconds'] / max(job['frames'] / 25, 0.04), 1)
    entry['peakGB'] = round(torch.cuda.max_memory_allocated() / 1024 ** 3, 2)
    seen = [x for x in DETAIL.get('log', []) if x]
    if seen:  # how much texture was restored (sharpen amount, grain level), first / middle / last frame
        entry['detail'] = [seen[0], seen[len(seen) // 2], seen[-1]]
    report.append(entry)
    print('JOB', json.dumps(entry), flush=True)
    json.dump(report, open(report_path, 'w'), indent=1)
    torch.cuda.empty_cache()
