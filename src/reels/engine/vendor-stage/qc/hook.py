"""hook.py - the frame side of the HOOK gate (R3-A) on a rendered reel (any 9:16 size): reads 0-3 s, measures in the
stage band (y 340-1240 of a 1080x1920 frame, x 96-984) against the paper colour sampled in the side margins:
  ink0      share of band pixels that differ from paper in frame 0 (the hero object is on screen)
  motion_t  first time the band changes vs frame 0 (>= 0.3% of band pixels by > 20 grey levels)
  ink_min   the emptiest frame in 0-3 s (an empty paper frame or a title card with nothing in the band reads ~0)
Frames are scaled to 270x480 with area averaging (the paper grain averages out). Prints one line, writes --json.
    python -X utf8 hook.py <video.mp4> [--json out.json] [--secs 3]
"""
import argparse
import json
import subprocess
import sys

import numpy as np

W, H = 270, 480
BAND = (340 // 4, 1240 // 4)        # rows in the 270x480 frame
INK_X = (96 // 4, 984 // 4)          # columns where moves live
PAPER_X = (0, 48 // 4)               # side margin: paper only (cards stay inside x 96..984)
INK_DIFF, MOVE_DIFF, MOVE_SHARE = 40, 20, 0.003


def frames(video, secs):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-t', str(secs), '-i', video, '-vf', f'scale={W}:{H}:flags=area',
                          '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], capture_output=True)
    if raw.returncode != 0:
        raise SystemExit(f'ffmpeg failed: {raw.stderr.decode(errors="replace").strip().splitlines()[-1:]}')
    a = np.frombuffer(raw.stdout, dtype=np.uint8)
    n = len(a) // (W * H)
    if n < 2:
        raise SystemExit('hook.py: fewer than 2 frames decoded')
    return a[: n * W * H].reshape(n, H, W).astype(np.int16)


def fps_of(video):
    r = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=r_frame_rate',
                        '-of', 'csv=p=0', video], capture_output=True, text=True).stdout.strip().splitlines()[0].strip(' ,')
    num, _, den = r.partition('/')
    return float(num) / float(den or 1)


def ink(fr):
    band = fr[BAND[0]:BAND[1]]
    paper = np.median(np.concatenate([band[:, PAPER_X[0]:PAPER_X[1]], band[:, W - PAPER_X[1]:]], axis=1))
    return float((np.abs(band[:, INK_X[0]:INK_X[1]] - paper) > INK_DIFF).mean())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('video')
    ap.add_argument('--json')
    ap.add_argument('--secs', type=float, default=3.0)
    a = ap.parse_args()
    fps = fps_of(a.video)
    fr = frames(a.video, a.secs)
    inks = [ink(f) for f in fr]
    b0 = fr[0][BAND[0]:BAND[1], INK_X[0]:INK_X[1]]
    motion_t = None
    for i in range(1, len(fr)):
        if (np.abs(fr[i][BAND[0]:BAND[1], INK_X[0]:INK_X[1]] - b0) > MOVE_DIFF).mean() >= MOVE_SHARE:
            motion_t = round(i / fps, 3)
            break
    k = int(np.argmin(inks))
    res = {'fps': fps, 'frames': len(fr), 'ink0': round(inks[0], 4), 'ink_min': round(inks[k], 4), 'ink_min_t': round(k / fps, 3),
           'motion_t': motion_t}
    print(f"hook: ink frame0 {res['ink0'] * 100:.1f}%, motion from {motion_t} s, emptiest {res['ink_min'] * 100:.1f}% at {res['ink_min_t']} s ({len(fr)} frames)")
    if a.json:
        with open(a.json, 'w', encoding='utf-8') as f:
            json.dump(res, f, indent=2)


if __name__ == '__main__':
    sys.exit(main())
