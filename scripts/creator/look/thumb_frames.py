# Thumbnail frames: his best moments in a take for a cover (eyes open, looking into the lens, sharp,
# head straight, a lively face), plus where the face is so the cover can frame it.
# Pass 1 scores frames at --fps on a small copy (cheap on an 8 GB laptop); pass 2 writes only the
# picked frames at full resolution. Picks are at least 2 s apart.
#   python -I thumb_frames.py <out dir> <take.mp4>[@from-to] ... [--fps 2] [--top 4] [--width 720]
# Prints JSON: [{ file, take, t, width, height, face: { cx, cy, h }, score, eyes_open, gaze, mouth }].
# face.h = forehead-to-chin height in the written frame's pixels; cx, cy = its centre.
import argparse
import json
import os
import subprocess

import cv2
import mediapipe as mp
import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument('out')
ap.add_argument('specs', nargs='+')
ap.add_argument('--fps', type=float, default=2.0)
ap.add_argument('--top', type=int, default=4)
ap.add_argument('--width', type=int, default=720)
ap.add_argument('--expressive', action='store_true')   # pro covers: favour raised brows / a mouth caught mid-word
ap.add_argument('--ffmpeg', default='ffmpeg')            # the app passes the FFmpeg it found (it may not be on PATH)
ap.add_argument('--ffprobe', default='ffprobe')
a = ap.parse_args()
os.makedirs(a.out, exist_ok=True)
mesh = mp.solutions.face_mesh.FaceMesh(static_image_mode=True, max_num_faces=2, refine_landmarks=True)
L_EYE, R_EYE = (33, 133, 159, 145, 468), (362, 263, 386, 374, 473)    # corners, lids, iris centre
FOREHEAD, CHIN = 10, 152


def size_of(path):
    try:
        # -protocol_whitelist file: only a local file is ever read (a path that is really a URL is refused).
        probe = subprocess.run([a.ffprobe, '-v', 'error', '-protocol_whitelist', 'file', '-select_streams', 'v:0', '-show_entries',
                                'stream=width,height:stream_side_data=rotation', '-of', 'json', path], capture_output=True, text=True)
    except FileNotFoundError:
        raise SystemExit(f'ffprobe not found ({a.ffprobe}): pass --ffprobe')
    if probe.returncode != 0:
        raise SystemExit(f'cannot read {path}: {probe.stderr.strip()[:300]}')
    streams = json.loads(probe.stdout or '{}').get('streams') or []
    if not streams:
        raise SystemExit(f'{path} has no video stream')
    info = streams[0]
    w, h = info['width'], info['height']
    rot = 0
    for sd in info.get('side_data_list', []):
        rot = int(sd.get('rotation', 0))
    return (h, w) if abs(rot) in (90, 270) else (w, h)


def frames(path, t0, t1, fps, width):
    w, h = size_of(path)
    sh = int(round(h * width / w / 2) * 2)
    args = [a.ffmpeg, '-v', 'error', '-threads', '2', '-protocol_whitelist', 'file']
    if t0 is not None:
        args += ['-ss', f'{t0:.2f}']
    args += ['-i', path]
    if t1 is not None:
        args += ['-t', f'{t1 - (t0 or 0):.2f}']
    args += ['-vf', f'fps={fps},scale={width}:{sh}', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-']
    p = subprocess.Popen(args, stdout=subprocess.PIPE)
    k = 0
    try:
        while True:
            buf = p.stdout.read(width * sh * 3)
            if len(buf) < width * sh * 3:
                break
            yield (t0 or 0) + k / fps, np.frombuffer(buf, np.uint8).reshape(sh, width, 3)
            k += 1
    finally:
        p.kill()
        p.wait()


def eye(p, ids):
    c1, c2, up, lo, iris = (p[i] for i in ids)
    width = np.linalg.norm(c2 - c1) + 1e-6
    gx = float(np.dot(iris - c1, (c2 - c1) / width) / width)            # 0..1 along the eye, 0.5 = middle
    gy = float((iris[1] - (up[1] + lo[1]) / 2) / width)
    return gx, gy, float((lo[1] - up[1]) / width)


def measure(f):
    r = mesh.process(cv2.cvtColor(f, cv2.COLOR_BGR2RGB))
    if not r.multi_face_landmarks:
        return None
    faces = [np.array([(q.x * f.shape[1], q.y * f.shape[0]) for q in fl.landmark]) for fl in r.multi_face_landmarks]
    p = max(faces, key=lambda q: np.ptp(q[:, 0]))                       # his face: the largest
    iod = float(np.linalg.norm(p[[263, 362]].mean(0) - p[[33, 133]].mean(0)))
    lx, ly, lo_ = eye(p, L_EYE)
    rx, ry, ro_ = eye(p, R_EYE)
    mid = (p[234] + p[454]) / 2
    eye_y, chin_y = (p[33][1] + p[263][1]) / 2, p[CHIN][1]
    x0, x1, y0, y1 = int(p[:, 0].min()), int(p[:, 0].max()), int(p[:, 1].min()), int(p[:, 1].max())
    gray = cv2.cvtColor(f[max(0, y0):y1, max(0, x0):x1], cv2.COLOR_BGR2GRAY)
    # Room above the head: the forehead point (10) sits ~0.3 face-heights below the top of the hair.
    head_room = float((p[FOREHEAD][1] - 0.3 * (p[CHIN][1] - p[FOREHEAD][1])) / f.shape[0])
    # Eyebrows raised: brow (105 / 334) above the eye-corner line (33-133 / 362-263), per eye distance, compared
    # within a take. Not the eyelid: looking down drops the lid and faked a "raised brow" (12 Oct credit-card picks).
    brow = float(((p[[33, 133], 1].mean() - p[105][1]) + (p[[362, 263], 1].mean() - p[334][1])) / 2 / iod)
    return {
        'forehead_y': float(p[FOREHEAD][1] / f.shape[0]),
        'brow': brow,
        'head_room': head_room,
        'alone': len(faces) == 1,
        'gaze': abs((lx + rx) / 2 - 0.5) + abs((ly + ry) / 2) * 1.5,
        'yaw': abs(float((p[1][0] - mid[0]) / iod)),
        'roll': abs(float(np.degrees(np.arctan2(p[263][1] - p[33][1], p[263][0] - p[33][0])))),
        'pitch': abs(float((p[1][1] - eye_y) / (chin_y - eye_y + 1e-6)) - 0.42),
        'eyes_open': (lo_ + ro_) / 2,
        'mouth': float(np.linalg.norm(p[13] - p[14]) / iod),
        'sharp': float(cv2.Laplacian(gray, cv2.CV_64F).var()) if gray.size else 0.0,
        'face': {'cx': float((p[FOREHEAD][0] + p[CHIN][0]) / 2), 'cy': float((p[FOREHEAD][1] + p[CHIN][1]) / 2),
                 'h': float(p[CHIN][1] - p[FOREHEAD][1])},
    }


rows = []
for spec in a.specs:
    path, _, rng = spec.partition('@')
    t0, t1 = (float(x) for x in rng.split('-')) if rng else (None, None)
    for t, f in frames(path, t0, t1, a.fps, a.width):
        # The first moments of a clip (its first frame, a cut-in) catch eyes mid-blink too often for a cover (18 Oct).
        if t - (t0 or 0) < 0.3:
            continue
        m = measure(f)
        if m:
            rows.append({'path': path, 'take': os.path.basename(path), 't': round(t, 2), **m})
if not rows:
    raise SystemExit('no faces found')
best_sharp = {}
for r in rows:
    best_sharp[r['take']] = max(best_sharp.get(r['take'], 0), r['sharp'])
brow_stats = {}
for take in set(r['take'] for r in rows):
    v = np.array([r['brow'] for r in rows if r['take'] == take])
    brow_stats[take] = (float(np.median(v)), float(v.std() + 1e-6))
for r in rows:
    s = r['sharp'] / (best_sharp[r['take']] + 1e-6)
    med, sd = brow_stats[r['take']]
    r['brow_z'] = (r['brow'] - med) / sd
    # Lower is better. Eyes wide open and into the lens matter most on a cover; a mouth caught
    # mid-word (open a little) reads as lively, wide open or shut-tight reads as odd.
    lively = abs(r['mouth'] - 0.06)
    r['score'] = (3.0 * r['gaze'] + 2.0 * r['yaw'] + 0.04 * r['roll'] + 2.0 * r['pitch'] + 4.0 * max(0, 0.30 - r['eyes_open'])
                  + 1.5 * lively + 1.5 * (1 - s) + (0 if r['alone'] else 9)
                  + (6 if r['head_room'] < 0.01 and not a.expressive else 0))   # hair cut by the top edge (the pro look keeps the edge)
    if a.expressive:                                                     # a cover wants a lively face: brows up, mouth caught mid-word
        r['score'] += -0.6 * float(np.clip(r['brow_z'], -1, 2.5)) - 1.0 * min(r['mouth'], 0.12)
        r['score'] += 10.0 * max(0, 0.33 - r['eyes_open'])            # and eyes clearly open: a half-closed look kills a cover
        r['score'] += 6 if r['forehead_y'] < 0.03 else 0               # the top edge may cut his hair, never his forehead or eyes
rows.sort(key=lambda r: r['score'])
picked = []
for r in rows:
    if len(picked) >= a.top:
        break
    if any(q['take'] == r['take'] and abs(q['t'] - r['t']) < 2.0 for q in picked):
        continue
    full = None
    for attempt in range(2):          # a 4K decode can fail when the laptop is out of memory: one more try, then skip the frame
        raw = subprocess.run([a.ffmpeg, '-v', 'error', '-threads', '2', '-protocol_whitelist', 'file', '-ss', f"{r['t']:.3f}", '-i', r['path'], '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'],
                             capture_output=True).stdout
        full = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR) if raw else None
        if full is not None:
            break
    if full is None:
        continue
    k = full.shape[1] / a.width
    name = f"frame_{len(picked) + 1:02d}_{os.path.splitext(r['take'])[0][-9:]}_{r['t']:.1f}s.png"
    cv2.imwrite(os.path.join(a.out, name), full)
    picked.append({'file': os.path.join(a.out, name), 'take': r['take'], 't': r['t'], 'width': full.shape[1], 'height': full.shape[0],
                   'face': {key: round(v * k, 1) for key, v in r['face'].items()}, 'score': round(r['score'], 3),
                   'eyes_open': round(r['eyes_open'], 3), 'gaze': round(r['gaze'], 3), 'mouth': round(r['mouth'], 3)})
print(json.dumps(picked))
