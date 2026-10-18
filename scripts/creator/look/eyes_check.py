# Eyes on a cover (the critic, src/critic/cover.js): how open his eyes are on one image, measured as the cover
# picker measures them (thumb_frames.py: lid gap over eye width, both eyes averaged; it penalises under 0.30).
#   python -I eyes_check.py <image>
# Prints one JSON line: {"faces": n, "eyes_open": x or null, "gaze": g or null} (gaze 0 = into the lens).
import json
import sys

import cv2
import mediapipe as mp
import numpy as np

L_EYE, R_EYE = (33, 133, 159, 145, 468), (362, 263, 386, 374, 473)    # corners, lids, iris centre


def eye(p, ids):
    c1, c2, up, lo, iris = (p[i] for i in ids)
    width = np.linalg.norm(c2 - c1) + 1e-6
    gx = float(np.dot(iris - c1, (c2 - c1) / width) / width)
    gy = float((iris[1] - (up[1] + lo[1]) / 2) / width)
    return gx, gy, float((lo[1] - up[1]) / width)


def main():
    if len(sys.argv) != 2:
        raise SystemExit('usage: eyes_check.py <image>')
    img = cv2.imread(sys.argv[1])
    if img is None:
        print(json.dumps({'error': 'the image could not be read'}))
        return
    mesh = mp.solutions.face_mesh.FaceMesh(static_image_mode=True, max_num_faces=3, refine_landmarks=True)
    r = mesh.process(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))
    if not r.multi_face_landmarks:
        print(json.dumps({'faces': 0, 'eyes_open': None, 'gaze': None}))
        return
    faces = [np.array([(q.x * img.shape[1], q.y * img.shape[0]) for q in fl.landmark]) for fl in r.multi_face_landmarks]
    p = max(faces, key=lambda q: np.ptp(q[:, 0]))                       # his face: the largest
    lx, ly, lo_ = eye(p, L_EYE)
    rx, ry, ro_ = eye(p, R_EYE)
    print(json.dumps({'faces': len(faces), 'eyes_open': round((lo_ + ro_) / 2, 3),
                      'gaze': round(abs((lx + rx) / 2 - 0.5) + abs((ly + ry) / 2) * 1.5, 3)}))


main()
