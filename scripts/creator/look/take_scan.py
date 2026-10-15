# A take's face, measured through the take for the take chooser and the test-take check (AI Edit
# plan, stage 3-4): at --fps on a small copy, each frame where his face is found gives where his
# eyes look (0 = into the lens), whether they are open, how sharp his face is, and where his face
# sits in the frame. Nothing is written but the JSON on stdout; no frame leaves this PC. Same
# measures as thumb_frames.py (MediaPipe face mesh, bundled with the package).
#   python -I take_scan.py <take.mp4> [--fps 2] [--width 360] [--max-seconds 120] [--ffmpeg ffmpeg] [--ffprobe ffprobe]
# --max-seconds: read at most that much of the take (a file's header can claim any length).
# Prints JSON: { fps, width, height, rows: [[t, gaze, gaze_down, eyes_open, sharp, cx, cy, h, alone]] }
# (cx, cy, h: the face centre and forehead-to-chin height as shares of the frame's width / height).
import argparse
import json
import subprocess

import cv2
import mediapipe as mp
import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument('path')
ap.add_argument('--fps', type=float, default=2.0)
ap.add_argument('--width', type=int, default=360)
ap.add_argument('--max-seconds', type=float, default=0.0)
ap.add_argument('--ffmpeg', default='ffmpeg')
ap.add_argument('--ffprobe', default='ffprobe')
a = ap.parse_args()
mesh = mp.solutions.face_mesh.FaceMesh(static_image_mode=False, max_num_faces=2, refine_landmarks=True)
L_EYE, R_EYE = (33, 133, 159, 145, 468), (362, 263, 386, 374, 473)    # corners, lids, iris centre
FOREHEAD, CHIN = 10, 152


def size_of(path):
    # -protocol_whitelist file: only a local file is ever read (a path that is really a URL is refused).
    probe = subprocess.run([a.ffprobe, '-v', 'error', '-protocol_whitelist', 'file', '-select_streams', 'v:0', '-show_entries',
                            'stream=width,height:stream_side_data=rotation', '-of', 'json', path], capture_output=True, text=True)
    if probe.returncode != 0:
        raise SystemExit(f'cannot read the take: {probe.stderr.strip()[:200]}')
    streams = json.loads(probe.stdout or '{}').get('streams') or []
    if not streams:
        raise SystemExit('the take has no video stream')
    info = streams[0]
    w, h = info['width'], info['height']
    rot = 0
    for sd in info.get('side_data_list', []):
        rot = int(sd.get('rotation', 0))
    return (h, w) if abs(rot) in (90, 270) else (w, h)


def frames(path, fps, width, max_seconds):
    w, h = size_of(path)
    sh = int(round(h * width / w / 2) * 2)
    args = [a.ffmpeg, '-v', 'error', '-threads', '2', '-protocol_whitelist', 'file', '-i', path]
    if max_seconds > 0:
        args += ['-t', f'{max_seconds:.2f}']
    args += ['-vf', f'fps={fps},scale={width}:{sh}', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-']
    limit = int(max_seconds * fps) + 1 if max_seconds > 0 else None
    p = subprocess.Popen(args, stdout=subprocess.PIPE)
    k = 0
    try:
        while True:
            buf = p.stdout.read(width * sh * 3)
            if len(buf) < width * sh * 3:
                break
            yield k / fps, np.frombuffer(buf, np.uint8).reshape(sh, width, 3), sh
            k += 1
            if limit is not None and k >= limit:
                break
    finally:
        p.kill()
        p.wait()


def eye(p, ids):
    c1, c2, up, lo, iris = (p[i] for i in ids)
    width = np.linalg.norm(c2 - c1) + 1e-6
    gx = float(np.dot(iris - c1, (c2 - c1) / width) / width)            # 0..1 along the eye, 0.5 = middle
    gy = float((iris[1] - (up[1] + lo[1]) / 2) / width)                 # > 0: the iris sits low (looking down)
    return gx, gy, float((lo[1] - up[1]) / width)


def measure(f):
    r = mesh.process(cv2.cvtColor(f, cv2.COLOR_BGR2RGB))
    if not r.multi_face_landmarks:
        return None
    faces = [np.array([(q.x * f.shape[1], q.y * f.shape[0]) for q in fl.landmark]) for fl in r.multi_face_landmarks]
    p = max(faces, key=lambda q: np.ptp(q[:, 0]))                       # his face: the largest
    lx, ly, lo_ = eye(p, L_EYE)
    rx, ry, ro_ = eye(p, R_EYE)
    x0, x1, y0, y1 = int(p[:, 0].min()), int(p[:, 0].max()), int(p[:, 1].min()), int(p[:, 1].max())
    gray = cv2.cvtColor(f[max(0, y0):y1, max(0, x0):x1], cv2.COLOR_BGR2GRAY)
    return [
        round(abs((lx + rx) / 2 - 0.5) + abs((ly + ry) / 2) * 1.5, 3),     # gaze: 0 = into the lens
        round((ly + ry) / 2, 3),                                         # gaze_down: > 0 looking below the lens
        round((lo_ + ro_) / 2, 3),                                       # eyes_open (lid gap per eye width)
        round(float(cv2.Laplacian(gray, cv2.CV_64F).var()) if gray.size else 0.0, 1),
        round(float((p[FOREHEAD][0] + p[CHIN][0]) / 2 / f.shape[1]), 3),
        round(float((p[FOREHEAD][1] + p[CHIN][1]) / 2 / f.shape[0]), 3),
        round(float((p[CHIN][1] - p[FOREHEAD][1]) / f.shape[0]), 3),
        1 if len(faces) == 1 else 0,
    ]


rows = []
height = None
for t, f, sh in frames(a.path, a.fps, a.width, a.max_seconds):
    height = sh
    m = measure(f)
    if m:
        rows.append([round(t, 2), *m])
print(json.dumps({'fps': a.fps, 'width': a.width, 'height': height, 'rows': rows}))
