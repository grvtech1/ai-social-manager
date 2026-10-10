# Avatar-source survey of one phone recording (read-only). Every 3rd frame:
# face size/position, faces in frame, gaze (iris in eye opening) + head yaw/pitch, mouth opening,
# teeth visibility, face/mouth edge energy, camera shake (background phase correlation), hands
# near the mouth, glasses-lens colour cast/specular. Writes <out>/<name>.csv and a 1-fps contact
# sheet. Timestamps come from the container (the phone files are VFR). Needs Python 3.12 with
# mediapipe 0.10.21, opencv-python and numpy (a local venv; nothing is uploaded).
#   python -I observe.py <video> <out dir>
# Gaze here is RELATIVE (where he looks most of the time), not calibrated eye contact.
import csv
import json
import os
import sys

import cv2
import mediapipe as mp
import numpy as np

video, out_dir = sys.argv[1:3]
name = os.path.splitext(os.path.basename(video))[0]
STEP = 3
cap = cv2.VideoCapture(video)
mesh = mp.solutions.face_mesh.FaceMesh(static_image_mode=False, max_num_faces=2, refine_landmarks=True)
hands = mp.solutions.hands.Hands(static_image_mode=False, max_num_hands=2, model_complexity=0)
INNER = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191]
OUTER = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]
EYE_R, EYE_L = [33, 160, 158, 133, 153, 144], [362, 385, 387, 263, 373, 380]
rows, sheet, prev_bg, k, next_sheet = [], [], None, 0, 0.0
while True:
    ok = cap.grab()
    if not ok:
        break
    if k % STEP:
        k += 1
        continue
    ok, f = cap.retrieve()
    if f.shape[1] > f.shape[0]:  # phone portrait stored landscape + display matrix -90 (not applied by OpenCV here)
        f = cv2.rotate(f, cv2.ROTATE_90_CLOCKWISE)
    t = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000
    k += 1
    H, W = f.shape[:2]
    rgb = cv2.cvtColor(f, cv2.COLOR_BGR2RGB)
    r = mesh.process(rgb)
    row = {'t': round(t, 3), 'faces': len(r.multi_face_landmarks or [])}
    small = cv2.resize(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY), (W // 4, H // 4)).astype(np.float32)
    bgmask = np.ones_like(small)
    if r.multi_face_landmarks:
        lm = r.multi_face_landmarks[0].landmark
        pt = np.array([[p.x * W, p.y * H] for p in lm], np.float32)
        P = lambda i: pt[i]
        x0, y0 = pt.min(0)
        x1, y1 = pt.max(0)
        fh = y1 - y0
        row.update(face_h=round(fh / H, 3), face_cx=round((x0 + x1) / 2 / W, 3), face_cy=round((y0 + y1) / 2 / H, 3))
        bx0, by0, bx1, by1 = [int(v) // 4 for v in (x0 - fh * 0.6, y0 - fh * 0.5, x1 + fh * 0.6, H)]
        bgmask[max(0, by0):, max(0, bx0):max(0, bx1)] = 0  # face, hair and body out of the shake measure

        def ratio(iris, a, b, top, bot):
            return ((P(iris)[0] - P(a)[0]) / (P(b)[0] - P(a)[0]), (P(iris)[1] - P(top)[1]) / max(P(bot)[1] - P(top)[1], 1e-4))
        rx, ry = ratio(468, 33, 133, 159, 145)
        lx, ly = ratio(473, 362, 263, 386, 374)
        row.update(gx=round((rx + lx) / 2, 4), gy=round((ry + ly) / 2, 4))
        row['yaw'] = round(float((P(1)[0] - (P(234)[0] + P(454)[0]) / 2) / (P(454)[0] - P(234)[0])), 4)
        eye_y = (P(159)[1] + P(386)[1]) / 2
        row['pitch'] = round(float((P(1)[1] - eye_y) / (P(152)[1] - eye_y)), 4)  # nose drop between eyes and chin
        row['eye_open'] = round(float((np.linalg.norm(P(159) - P(145)) + np.linalg.norm(P(386) - P(374))) / 2 / fh), 4)
        row['mouth_open'] = round(float(np.linalg.norm(P(13) - P(14)) / fh), 4)
        row['mouth_w'] = round(float(np.linalg.norm(P(61) - P(291)) / fh), 4)
        inner = np.zeros((H, W), np.uint8)
        cv2.fillPoly(inner, [pt[INNER].astype(np.int32)], 1)
        if int(inner.sum()) > 30:
            hsv = cv2.cvtColor(f, cv2.COLOR_BGR2HSV)
            m = inner > 0
            row['teeth'] = round(float(((hsv[..., 2][m] > 150) & (hsv[..., 1][m] < 90)).mean()), 3)
        else:
            row['teeth'] = 0.0
        fx0, fy0, fx1, fy1 = [int(v) for v in (max(0, x0), max(0, y0), min(W, x1), min(H, y1))]
        face = cv2.resize(cv2.cvtColor(f[fy0:fy1, fx0:fx1], cv2.COLOR_BGR2GRAY), (256, 320))
        row['sharp'] = round(float(cv2.Laplacian(face, cv2.CV_32F).var()), 1)
        mo = pt[OUTER]
        mx0, my0 = np.maximum(mo.min(0).astype(int) - 6, 0)
        mx1, my1 = np.minimum(mo.max(0).astype(int) + 6, [W, H])
        if mx1 - mx0 > 10 and my1 - my0 > 5:  # mouth inside the frame
            mouth = cv2.resize(cv2.cvtColor(f[my0:my1, mx0:mx1], cv2.COLOR_BGR2GRAY), (200, 100))
            row['mouth_sharp'] = round(float(cv2.Laplacian(mouth, cv2.CV_32F).var()), 1)
        lens = []
        for ids in (EYE_R, EYE_L):
            e = pt[ids]
            c = e.mean(0)
            half = np.array([np.ptp(e[:, 0]) * 0.9, np.ptp(e[:, 0]) * 0.7])
            ex0, ey0 = (c - half).astype(int)
            ex1, ey1 = (c + half).astype(int)
            lens.append(f[max(0, ey0):ey1, max(0, ex0):ex1].reshape(-1, 3).astype(np.float32))
        lens = np.vstack(lens)
        b, g, rr = lens[:, 0], lens[:, 1], lens[:, 2]
        row['lens_green'] = round(float(np.mean(g - (rr + b) / 2)), 2)
        row['lens_spec'] = round(float(np.mean(lens.max(1) > 235)), 4)
        hr = hands.process(rgb)
        near = 0
        for hl in (hr.multi_hand_landmarks or []):
            hp = np.array([[p.x * W, p.y * H] for p in hl.landmark])
            if (np.linalg.norm(hp - (P(13) + P(14)) / 2, axis=1) < fh * 0.35).any():
                near = 2
            elif near == 0 and (hp[:, 1] < y1).any():
                near = 1  # hand raised to face height
        row['hand'] = near
    if prev_bg is not None:
        m = bgmask * prev_bg[1]
        (dx, dy), _ = cv2.phaseCorrelate(prev_bg[0] * m, small * m)
        row['shake_px'] = round(float(np.hypot(dx, dy)) * 4, 2)
    prev_bg = (small, bgmask)
    rows.append(row)
    if t >= next_sheet:
        tile = cv2.resize(f, (180, 320), interpolation=cv2.INTER_AREA)
        cv2.putText(tile, f'{t:.0f}s', (4, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (0, 255, 255), 2)
        sheet.append(tile)
        next_sheet += 1.0
keys = sorted({k for r in rows for k in r}, key=lambda x: (x != 't', x))
with open(f'{out_dir}/{name}.csv', 'w', newline='') as fh_:
    w = csv.DictWriter(fh_, fieldnames=keys)
    w.writeheader()
    w.writerows(rows)
cols = 12
while len(sheet) % cols:
    sheet.append(np.zeros_like(sheet[0]))
cv2.imwrite(f'{out_dir}/{name}-sheet.jpg', np.vstack([np.hstack(sheet[i:i + cols]) for i in range(0, len(sheet), cols)]), [cv2.IMWRITE_JPEG_QUALITY, 85])
print(json.dumps({'file': name, 'frame_size': [W, H], 'samples': len(rows)}))
