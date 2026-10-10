# Real lip texture on the twin's lips. The lip-sync model draws smooth, pale, glossy lips (no
# creases, a light rim on the upper lip). For every twin frame, his real lips from the matching
# frame of the original take are warped onto the twin's lip shape (MediaPipe's 20 outer + 20 inner
# lip points, a ring of triangles), and the twin's lips take their fine texture (creases, pores)
# and their colour (pink centre, darker edges) from them. The shape, opening and timing stay the
# twin's, so the lip-sync is unchanged; teeth and the inside of the mouth are not touched.
#   python -I lipfix.py <twin.mp4> <base.mp4> <report.json> <out.mp4> [--from F --to F]
# (frames of twin.mp4 past `switch` are take 1 shown 6 % larger: landmarks absorb that.)
import argparse
import json
import subprocess

import cv2
import mediapipe as mp
import numpy as np

OUTER = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]
INNER = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191]
N = len(OUTER)
# Triangles of the ring between the outer and inner lip lines (both run from the left corner
# along the lower lip, then back along the upper lip).
TRIS = [t for i in range(N) for t in ((i, (i + 1) % N, N + i), ((i + 1) % N, N + (i + 1) % N, N + i))]
DETAIL_SIGMA = 2.0   # px: finer than this is texture (creases, pores), coarser is shading
DETAIL_GAIN = 0.7    # the original's creases at 70 %: full strength looked crumpled next to the twin's soft shading
EDGE_IN = 3          # px: texture and colour stay this far inside the lip line (MediaPipe's line is not the exact edge)
FEATHER = 2.0        # px: soft blend into the twin's own lip edge
SMOOTH = 0.5         # landmark smoothing over frames (0 = none), so the texture never swims

ap = argparse.ArgumentParser()
ap.add_argument('twin')
ap.add_argument('base')
ap.add_argument('report')
ap.add_argument('out')
ap.add_argument('--from', dest='first', type=int, default=0)
ap.add_argument('--to', dest='last', type=int, default=10 ** 9)
ap.add_argument('--clip', action='store_true', help='write only the frames from --from to --to (a quick test)')
ap.add_argument('--inner-edge', type=int, default=None, help='px kept clear of the inner lip line (default: EDGE_IN, as before)')
args = ap.parse_args()

plan = json.load(open(args.report))['plan']


def base_index(k):
    for p in plan:
        if p['from'] <= k < p['from'] + p['frames']:
            return p['baseFrom'] + k - p['from']
    return None


def lip_points(mesh, frame):
    r = mesh.process(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
    if not r.multi_face_landmarks:
        return None
    lm = r.multi_face_landmarks[0].landmark
    h, w = frame.shape[:2]
    return np.array([[lm[i].x * w, lm[i].y * h] for i in OUTER + INNER], np.float32)


def ring_mask(shape, pts, feather):
    m = np.zeros(shape[:2], np.float32)
    cv2.fillPoly(m, [pts[:N].astype(np.int32)], 1.0)
    cv2.fillPoly(m, [pts[N:].astype(np.int32)], 0.0)
    return cv2.GaussianBlur(m, (0, 0), feather) if feather else m


def warp_ring(src, src_pts, dst_pts, shape):
    # Piecewise-affine: each triangle of the original's lip ring onto the twin's.
    out = np.zeros(shape, np.float32)
    for a, b, c in TRIS:
        s = np.float32([src_pts[a], src_pts[b], src_pts[c]])
        d = np.float32([dst_pts[a], dst_pts[b], dst_pts[c]])
        x, y, w, h = cv2.boundingRect(d)
        if w < 1 or h < 1:
            continue
        x0, y0 = max(0, x - 2), max(0, y - 2)
        x1, y1 = min(shape[1], x + w + 2), min(shape[0], y + h + 2)
        M = cv2.getAffineTransform(s, d - np.float32([x0, y0]))
        patch = cv2.warpAffine(src, M, (x1 - x0, y1 - y0), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
        tri = np.zeros((y1 - y0, x1 - x0), np.float32)
        cv2.fillConvexPoly(tri, np.int32(d - np.float32([x0, y0])), 1.0)
        out[y0:y1, x0:x1] = out[y0:y1, x0:x1] * (1 - tri[..., None]) + patch * tri[..., None]
    return out


def match_colour(src_lab, ref_lab, mask):
    # The twin's lip colour (mean and spread per Lab channel) moved to the original's.
    m = mask > 0.5
    if m.sum() < 50:
        return src_lab
    out = src_lab.copy()
    for ch in range(3):
        s, r = src_lab[..., ch][m], ref_lab[..., ch][m]
        out[..., ch] = (src_lab[..., ch] - s.mean()) * (min(r.std() / max(s.std(), 1e-3), 1.6)) + r.mean()
    return out


twin = cv2.VideoCapture(args.twin)
base = cv2.VideoCapture(args.base)
fps = twin.get(cv2.CAP_PROP_FPS)
W, H = int(twin.get(cv2.CAP_PROP_FRAME_WIDTH)), int(twin.get(cv2.CAP_PROP_FRAME_HEIGHT))
mesh_t = mp.solutions.face_mesh.FaceMesh(static_image_mode=False, refine_landmarks=True, max_num_faces=1)
mesh_b = mp.solutions.face_mesh.FaceMesh(static_image_mode=True, refine_landmarks=True, max_num_faces=1)
enc = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-s', f'{W}x{H}', '-r', str(fps), '-i', '-',
                        *([] if args.clip else ['-i', args.twin]), '-map', '0:v', *([] if args.clip else ['-map', '1:a']), '-c:v', 'libx264', '-preset', 'slow', '-crf', '12', '-pix_fmt', 'yuv420p',
                        *([] if args.clip else ['-c:a', 'copy']), '-movflags', '+faststart', args.out], stdin=subprocess.PIPE)
prev_t = prev_b = None
done = skipped = 0
k = 0
state = {'pos': -1, 'frame': None, 'cap': base}


def base_frame(i):
    # The original is read forward (seeking an H.264 file frame by frame is slow and inexact).
    if i < state['pos']:
        state['cap'].release()
        state['cap'] = cv2.VideoCapture(args.base)
        state['pos'] = -1
    while state['pos'] < i:
        ok, g = state['cap'].read()
        if not ok:
            return False, None
        state['pos'] += 1
        state['frame'] = g
    return True, state['frame']
while True:
    ok, f = twin.read()
    if not ok:
        break
    out = f
    bk = base_index(k)
    if args.first <= k <= args.last and bk is not None:
        okb, g = base_frame(bk)
        pt = lip_points(mesh_t, f)
        pb = lip_points(mesh_b, g) if okb else None
        if pt is not None and pb is not None:
            pt = pt if prev_t is None else SMOOTH * prev_t + (1 - SMOOTH) * pt
            pb = pb if prev_b is None else SMOOTH * prev_b + (1 - SMOOTH) * pb
            prev_t, prev_b = pt, pb
            warped = warp_ring(g.astype(np.float32), pb, pt, f.shape)
            hard = ring_mask(f.shape, pt, 0)
            if args.inner_edge is None:
                inner = cv2.erode(hard, np.ones((2 * EDGE_IN + 1, 2 * EDGE_IN + 1), np.uint8))
            else:
                # 7 Oct 2026 review: stay EDGE_IN px inside the outer lip line (a seam there showed),
                # but reach --inner-edge px of the line where the lips meet: the untouched band
                # there was the smooth, pale strip seen at 5.6 s and 7.48 s of the 09 look test.
                outer_m = np.zeros(f.shape[:2], np.float32)
                cv2.fillPoly(outer_m, [pt[:N].astype(np.int32)], 1.0)
                inner_m = np.zeros(f.shape[:2], np.float32)
                cv2.fillPoly(inner_m, [pt[N:].astype(np.int32)], 1.0)
                grow = 2 * args.inner_edge + 1
                inner = cv2.erode(outer_m, np.ones((2 * EDGE_IN + 1, 2 * EDGE_IN + 1), np.uint8)) * (1 - cv2.dilate(inner_m, np.ones((grow, grow), np.uint8)))
            soft = cv2.GaussianBlur(inner, (0, 0), FEATHER)
            ff = f.astype(np.float32)
            if args.inner_edge is not None:
                # Where the real lips were apart, the warp carries the dark inside of his mouth onto
                # lip tissue: never take texture or colour from there (L* below ~30).
                lw = cv2.cvtColor(np.clip(warped, 0, 255).astype(np.uint8), cv2.COLOR_BGR2LAB)[..., 0].astype(np.float32) * 100 / 255
                soft = soft * cv2.GaussianBlur(np.clip((lw - 25) / 10, 0, 1), (0, 0), 1.5)
            blur = lambda x: cv2.GaussianBlur(x, (0, 0), DETAIL_SIGMA)
            # Shading from the twin (its shape), texture from the original, colour matched to the original.
            low_t = cv2.cvtColor(np.clip(blur(ff), 0, 255).astype(np.uint8), cv2.COLOR_BGR2LAB).astype(np.float32)
            low_o = cv2.cvtColor(np.clip(blur(warped), 0, 255).astype(np.uint8), cv2.COLOR_BGR2LAB).astype(np.float32)
            low = cv2.cvtColor(np.clip(match_colour(low_t, low_o, hard), 0, 255).astype(np.uint8), cv2.COLOR_LAB2BGR).astype(np.float32)
            detail = warped - blur(warped)
            out = np.clip(soft[..., None] * (low + DETAIL_GAIN * detail) + (1 - soft[..., None]) * ff, 0, 255).astype(np.uint8)
            done += 1
        else:
            prev_t = prev_b = None
            skipped += 1
    if not args.clip or args.first <= k <= args.last:
        enc.stdin.write(out.tobytes())
    k += 1
enc.stdin.close()
enc.wait()
print(json.dumps({'frames': k, 'fixed': done, 'skipped': skipped}))
