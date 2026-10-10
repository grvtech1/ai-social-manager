# His real hand back in front of his mouth. Where a hand crosses the lower face in the original
# take, the lip-sync model draws lips over the fingers (they blur away), and lipfix.py would carry
# finger colour onto the lips (a pale blob). For those frames this starts from the twin before the
# lip-texture fix and lays his real hand from the original frame on top (a mask built from
# MediaPipe Hands: each finger as a thick line, the palm as a polygon), so the hand stays in front.
#   python -I handfix.py <twin-final.mp4> <twin-before-lipfix.mp4> <base.mp4> <report.json> <out.mp4>
#       [--zoom-from F --crop X,Y,W,H]   (the frames from F were cropped X,Y,W,H and scaled back up
#                                         when the later take was aligned: the hand gets the same)
# Prints the frames it changed. Find them first with the scan in the ai-twin-video skill.
import argparse
import json
import subprocess

import cv2
import mediapipe as mp
import numpy as np

FINGERS = [[0, 1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]]
PALM = [0, 1, 5, 9, 13, 17]

ap = argparse.ArgumentParser()
ap.add_argument('final')
ap.add_argument('before')
ap.add_argument('base')
ap.add_argument('report')
ap.add_argument('out')
ap.add_argument('--zoom-from', type=int, default=10 ** 9)
ap.add_argument('--crop', default=None)
args = ap.parse_args()
plan = json.load(open(args.report))['plan']
crop = [int(v) for v in args.crop.split(',')] if args.crop else None


def base_index(k):
    return next((p['baseFrom'] + k - p['from'] for p in plan if p['from'] <= k < p['from'] + p['frames']), None)


def hand_mask(shape, hands_lms):
    h, w = shape[:2]
    m = np.zeros((h, w), np.uint8)
    for lm in hands_lms:
        pts = np.array([[p.x * w, p.y * h] for p in lm.landmark], np.float32)
        width = max(8, int(np.linalg.norm(pts[5] - pts[9]) * 1.25))
        cv2.fillPoly(m, [pts[PALM].astype(np.int32)], 255)
        for chain in FINGERS:
            for a, b in zip(chain, chain[1:]):
                cv2.line(m, tuple(pts[a].astype(int)), tuple(pts[b].astype(int)), 255, width)
            cv2.circle(m, tuple(pts[chain[-1]].astype(int)), width // 2, 255, -1)
    m = cv2.dilate(m, np.ones((9, 9), np.uint8))
    return cv2.GaussianBlur(m.astype(np.float32) / 255, (0, 0), 3)


hands = mp.solutions.hands.Hands(static_image_mode=False, max_num_hands=2, min_detection_confidence=0.4)
face = mp.solutions.face_mesh.FaceMesh(static_image_mode=False)
fin, bef, base = cv2.VideoCapture(args.final), cv2.VideoCapture(args.before), cv2.VideoCapture(args.base)
fps = fin.get(cv2.CAP_PROP_FPS)
W, H = int(fin.get(cv2.CAP_PROP_FRAME_WIDTH)), int(fin.get(cv2.CAP_PROP_FRAME_HEIGHT))
enc = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-s', f'{W}x{H}', '-r', str(fps), '-i', '-',
                        '-i', args.final, '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'slow', '-crf', '12', '-pix_fmt', 'yuv420p',
                        '-c:a', 'copy', '-movflags', '+faststart', args.out], stdin=subprocess.PIPE)
pos, g = -1, None
changed = []
k = 0
while True:
    ok, f = fin.read()
    okb, fb = bef.read()
    if not ok:
        break
    out = f
    bk = base_index(k)
    if bk is not None:
        while pos < bk:
            _, g = base.read()
            pos += 1
        src = g
        if crop and k >= args.zoom_from:
            x, y, cw, ch = crop
            src = cv2.resize(g[y:y + ch, x:x + cw], (W, H), interpolation=cv2.INTER_LANCZOS4)
        rgb = cv2.cvtColor(src, cv2.COLOR_BGR2RGB)
        hd, fm = hands.process(rgb), face.process(rgb)
        if hd.multi_hand_landmarks and fm.multi_face_landmarks:
            lm = fm.multi_face_landmarks[0].landmark
            x0, x1 = lm[234].x * W, lm[454].x * W
            y0, y1 = lm[1].y * H, lm[152].y * H + 30
            near = [hl for hl in hd.multi_hand_landmarks if any(x0 <= p.x * W <= x1 and y0 <= p.y * H <= y1 for p in hl.landmark)]
            if near:
                m = hand_mask(f.shape, near)[..., None]
                out = np.clip(m * src.astype(np.float32) + (1 - m) * fb.astype(np.float32), 0, 255).astype(np.uint8)
                changed.append(k)
    enc.stdin.write(out.tobytes())
    k += 1
enc.stdin.close()
enc.wait()
print(json.dumps({'frames': k, 'changed': changed}))
