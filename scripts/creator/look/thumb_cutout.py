# Cut-out of one cover frame: the app's MODNet matte (matte-worker.mjs, 512x896) refined at full resolution with a
# guided filter (as look_test.py does), so hair, ears, glasses and fingers follow the real picture. His pixels are
# never changed: the cut-out is the original frame plus an alpha channel.
#   python -I thumb_cutout.py <frame.png> <matte.png> <out dir> [--outline 14]
# Writes <name>_cutout.png (RGBA), <name>_outline.png (white sticker edge, RGBA) and <name>_edges.jpg (zoomed edge
# check: head top, both ears, a hand). Prints JSON { cutout, outline, edges, bbox }.
import argparse
import json
import os

import cv2
import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument('frame')
ap.add_argument('matte')
ap.add_argument('out')
ap.add_argument('--outline', type=int, default=14)
a = ap.parse_args()
os.makedirs(a.out, exist_ok=True)
name = os.path.splitext(os.path.basename(a.frame))[0]

img = cv2.imread(a.frame, cv2.IMREAD_COLOR)
h, w = img.shape[:2]
m = cv2.imread(a.matte, cv2.IMREAD_GRAYSCALE).astype(np.float32) / 255
m = cv2.resize(m, (w, h), interpolation=cv2.INTER_LINEAR)


def guided(I, p, r=10, eps=2e-3):
    mean = lambda x: cv2.boxFilter(x, -1, (r, r))
    mI, mp_ = mean(I), mean(p)
    ga = (mean(I * p) - mI * mp_) / (mean(I * I) - mI * mI + eps)
    gb = mp_ - ga * mI
    return np.clip(mean(ga) * I + mean(gb), 0, 1)


gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
alpha = guided(gray, m)
alpha = np.clip((alpha - 0.06) / 0.88, 0, 1)                 # no faint haze of the room around him
# keep only the largest connected body (stray specks of the wall go)
solid = (alpha > 0.5).astype(np.uint8)
n, lab, stats, _ = cv2.connectedComponentsWithStats(solid, 8)
if n > 1:
    keep = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    body = cv2.dilate((lab == keep).astype(np.uint8), np.ones((25, 25), np.uint8))
    alpha = alpha * body
a8 = (alpha * 255).astype(np.uint8)
cut = np.dstack([img, a8])
cv2.imwrite(os.path.join(a.out, f'{name}_cutout.png'), cut)

k = a.outline
ring = cv2.dilate((alpha > 0.45).astype(np.uint8) * 255, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * k + 1, 2 * k + 1)))
ring = cv2.GaussianBlur(ring, (0, 0), 1.5)
white = np.dstack([np.full((h, w), 255, np.uint8)] * 3 + [ring])
cv2.imwrite(os.path.join(a.out, f'{name}_outline.png'), white)

ys, xs = np.nonzero(alpha > 0.5)
bbox = [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())] if len(xs) else None

# Edge check: the cut-out on mid-grey and on dark, around the top of the head, the ears and the busiest edge.
def crop(cx, cy, s=260):
    x0, y0 = int(np.clip(cx - s // 2, 0, w - s)), int(np.clip(cy - s // 2, 0, h - s))
    rgb = img[y0:y0 + s, x0:x0 + s].astype(np.float32)
    al = alpha[y0:y0 + s, x0:x0 + s, None]
    on_grey = rgb * al + 128 * (1 - al)
    on_dark = rgb * al + 20 * (1 - al)
    return np.hstack([cv2.resize(x.astype(np.uint8), (s, s)) for x in (on_grey, on_dark)])


cells = []
if bbox:
    x0, y0, x1, y1 = bbox
    top_x = int(xs[ys < y0 + 40].mean()) if (ys < y0 + 40).any() else (x0 + x1) // 2
    cells.append(crop(top_x, y0 + 60))
    row = int(y0 + (y1 - y0) * 0.12)
    on_row = np.nonzero(alpha[row] > 0.5)[0]
    if len(on_row):
        cells.append(crop(int(on_row.min()), row))
        cells.append(crop(int(on_row.max()), row))
    edge = cv2.Canny((alpha * 255).astype(np.uint8), 50, 150)
    busy = cv2.boxFilter((edge > 0).astype(np.float32), -1, (121, 121))
    by, bx = np.unravel_index(np.argmax(busy), busy.shape)
    cells.append(crop(int(bx), int(by)))
sheet = np.vstack(cells) if cells else np.zeros((10, 10, 3), np.uint8)
cv2.imwrite(os.path.join(a.out, f'{name}_edges.jpg'), sheet, [cv2.IMWRITE_JPEG_QUALITY, 90])
print(json.dumps({'cutout': os.path.join(a.out, f'{name}_cutout.png'), 'outline': os.path.join(a.out, f'{name}_outline.png'),
                  'edges': os.path.join(a.out, f'{name}_edges.jpg'), 'bbox': bbox}))
