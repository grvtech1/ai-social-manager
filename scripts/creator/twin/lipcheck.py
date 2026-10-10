# Lip-sync and lip-shape check with MediaPipe Face Mesh (inner-lip landmarks 13/14, mouth
# corners 61/291, eye corners 33/263 for scale).
#   python -I lipcheck.py <video> [--audio FILE --offset S] [--frames N] [--json OUT]
# Per frame: mouth opening = inner-lip gap / eye distance. Voice = loudness per frame. Prints:
#   - the lag (frames) where opening and loudness agree best, and how strongly (Pearson r);
#   - how wide the mouth opens while speaking (median and 90th percentile) and how often it is
#     closed in pauses; real speech is the yardstick (run it on his real take too).
import argparse
import json
import subprocess
import sys

import cv2
import mediapipe as mp
import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument('video')
ap.add_argument('--audio')
ap.add_argument('--offset', type=float, default=0.0)
ap.add_argument('--frames', type=int, default=0)
ap.add_argument('--json')
args = ap.parse_args()

cap = cv2.VideoCapture(args.video)
fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
mesh = mp.solutions.face_mesh.FaceMesh(static_image_mode=False, max_num_faces=1, refine_landmarks=True, min_detection_confidence=0.5, min_tracking_confidence=0.5)
opening, width = [], []
while True:
    ok, frame = cap.read()
    if not ok or (args.frames and len(opening) >= args.frames):
        break
    res = mesh.process(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
    if not res.multi_face_landmarks:
        opening.append(np.nan)
        width.append(np.nan)
        continue
    lm = res.multi_face_landmarks[0].landmark
    h, w = frame.shape[:2]
    p = lambda i: np.array([lm[i].x * w, lm[i].y * h])
    eyes = np.linalg.norm(p(33) - p(263))
    opening.append(np.linalg.norm(p(13) - p(14)) / eyes)
    width.append(np.linalg.norm(p(61) - p(291)) / eyes)
n = len(opening)
opening, width = np.array(opening), np.array(width)

src = args.audio or args.video
pcm = subprocess.run(['ffmpeg', '-v', 'error', '-ss', str(args.offset), '-i', src, '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], capture_output=True, check=True).stdout
s = np.frombuffer(pcm, np.int16).astype(np.float32)
per = 16000 / fps
loud = np.array([np.log10(1 + np.sqrt(np.mean(s[int(i * per):int((i + 1) * per)] ** 2))) if int(i * per) < len(s) else 0.0 for i in range(n)])

ok = np.isfinite(opening)


def corr(lag):
    # lag > 0: the mouth moves `lag` frames after the voice.
    idx = np.arange(n)
    a = idx[(idx + lag >= 0) & (idx + lag < n)]
    x, y = loud[a], opening[a + lag]
    m = np.isfinite(y)
    return float(np.corrcoef(x[m], y[m])[0, 1]) if m.sum() > 20 else float('nan')


lags = {lag: corr(lag) for lag in range(-6, 7)}
best = max(lags, key=lambda k: -1 if np.isnan(lags[k]) else lags[k])
speaking = loud > np.percentile(loud, 55)
pause = loud < np.percentile(loud, 15)
out = {
    'video': args.video, 'frames': n, 'faceFound': round(float(ok.mean()), 3),
    'bestLag': best, 'r': round(lags[best], 3), 'rAtZero': round(lags[0], 3),
    'openWhileSpeakingMedian': round(float(np.nanmedian(opening[speaking])), 3),
    'openWhileSpeakingP90': round(float(np.nanpercentile(opening[speaking], 90)), 3),
    'openInPausesMedian': round(float(np.nanmedian(opening[pause])), 3),
    'widthMedian': round(float(np.nanmedian(width)), 3),
    'openingFrameToFrameJitter': round(float(np.nanmedian(np.abs(np.diff(opening)))), 4),
}
print(json.dumps(out, indent=1))
if args.json:
    json.dump({**out, 'opening': [None if np.isnan(v) else round(float(v), 4) for v in opening], 'loud': [round(float(v), 3) for v in loud]}, open(args.json, 'w'))
