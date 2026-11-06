"""clean-poses.py <muse-dir-copy> [pose-bbox.json] - scratch-copy cleanup + pose bbox, used by lib/assets.mjs.

1. drop stray specks (< 400 px alpha islands) from the Muse pose PNGs (pose_point_up_left.png carries a 9 px speck near (762,40) that shows
   as a stray mark with the sticker outline). Operates on the COPY only; the original rig files are never touched.
2. with a second argument: write {pose: [x0, y0, x1]} = bbox of the visible pixels (alpha > 0) of every pose PNG, the geometry
   presenter-plan.js needs for poses its built-in r7 table does not list.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

d = Path(sys.argv[1])
bbox = {}
for f in sorted(d.glob('pose_*.png')):
    im = Image.open(f).convert('RGBA')
    a = np.asarray(im).copy()
    lab, k = ndimage.label(a[..., 3] > 0)
    if k > 1:
        sizes = ndimage.sum(np.ones_like(lab), lab, range(1, k + 1))
        dropped = 0
        for i, s in enumerate(sizes):
            if s < 400:
                a[lab == i + 1] = 0
                dropped += int(s)
        if dropped:
            Image.fromarray(a, 'RGBA').save(f)
            print('cleaned', f.name, 'removed', dropped, 'px')
    ys, xs = np.where(a[..., 3] > 0)
    bbox[f.stem[len('pose_'):]] = [int(xs.min()), int(ys.min()), int(xs.max())]
if len(sys.argv) > 2:
    Path(sys.argv[2]).write_text(json.dumps(bbox), encoding='utf-8')
    print('pose bbox ->', sys.argv[2], len(bbox), 'poses')
