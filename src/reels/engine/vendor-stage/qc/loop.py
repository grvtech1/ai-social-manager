"""loop.py - the loop seam (R3-C): how different the LAST frame is from the FIRST frame of a rendered reel, as the mean
absolute difference in grey levels (0-255) at 270x480 (area-scaled, so grain and x264 noise average out):
  band   the stage band (y 340-1240 of 1080x1920, x 96-984): the carried element must line up
  full   the whole frame (headline, tracker and presenter pose differ at the seam by design; reported, not gated)
    python -X utf8 loop.py <video.mp4> [--json out.json]
"""
import argparse
import json
import subprocess

import numpy as np

W, H = 270, 480
BAND = (340 // 4, 1240 // 4)
INK_X = (96 // 4, 984 // 4)


def grab(video, args):
    r = subprocess.run(['ffmpeg', '-v', 'error', *args, '-i', video, '-vf', f'scale={W}:{H}:flags=area', '-pix_fmt', 'gray',
                        '-f', 'rawvideo', '-'], capture_output=True)
    a = np.frombuffer(r.stdout, dtype=np.uint8)
    n = len(a) // (W * H)
    if n < 1:
        raise SystemExit(f'loop.py: no frame decoded ({r.stderr.decode(errors="replace").strip()[-200:]})')
    return a[(n - 1) * W * H: n * W * H].reshape(H, W).astype(np.int16), a[: W * H].reshape(H, W).astype(np.int16)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('video')
    ap.add_argument('--json')
    a = ap.parse_args()
    dur = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', a.video],
                               capture_output=True, text=True).stdout.strip().strip(','))
    _, first = grab(a.video, ['-t', '0.05'])
    last, _ = grab(a.video, ['-ss', f'{max(0.0, dur - 0.5):.3f}'])
    d = np.abs(last - first)
    band = float(d[BAND[0]:BAND[1], INK_X[0]:INK_X[1]].mean())
    res = {'band': round(band, 2), 'full': round(float(d.mean()), 2), 'dur': dur}
    print(f"loop seam: stage band {res['band']} grey levels, full frame {res['full']}")
    if a.json:
        with open(a.json, 'w', encoding='utf-8') as f:
            json.dump(res, f, indent=2)


if __name__ == '__main__':
    main()
