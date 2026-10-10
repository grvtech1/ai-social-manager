# Summarise observe.py CSVs: per-file stats and clean "avatar base" runs of >= 3 s (one face,
# iris within 0.08 of the file's median position, |yaw| <= 0.12, no hand near the mouth, camera
# shake <= 6 px per sample, face edge energy >= 60 % of the file median). The gaze rule is
# relative: it finds where he looks MOST, not proof that it is the lens. Ranges are source-local.
#   python -I summarize.py <csv> [<csv> ...]
import csv
import json
import sys

import numpy as np


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return np.nan


for path in sys.argv[1:]:
    rows = list(csv.DictReader(open(path)))
    t = np.array([num(r['t']) for r in rows])
    col = lambda k: np.array([num(r.get(k)) for r in rows])
    faces, fh, gx, gy, yaw = col('faces'), col('face_h'), col('gx'), col('gy'), col('yaw')
    sharp, msharp, shake, hand, teeth, mo = col('sharp'), col('mouth_sharp'), col('shake_px'), col('hand'), col('teeth'), col('mouth_open')
    lg, eo = col('lens_green'), col('eye_open')
    face = faces >= 1
    med_gx, med_gy, med_sh = np.nanmedian(gx[face]), np.nanmedian(gy[face]), np.nanmedian(sharp[face])
    on = face & (np.abs(gx - med_gx) <= 0.08) & (np.abs(gy - med_gy) <= 0.12) & (np.abs(yaw) <= 0.12)
    down = face & (gy - med_gy > 0.12)
    clean = on & (np.nan_to_num(hand) < 2) & (np.nan_to_num(shake) <= 6) & (sharp >= 0.6 * med_sh)
    runs, start = [], None
    for i, c in enumerate(clean):
        if c and start is None:
            start = i
        if (not c or i == len(clean) - 1) and start is not None:
            end = i if not c else i + 1
            if t[end - 1] - t[start] >= 3:
                runs.append((round(t[start], 1), round(t[end - 1], 1)))
            start = None
    blink = face & (eo < np.nanmedian(eo[face]) * 0.45)
    dur = t[-1] - t[0]
    print(json.dumps({
        'file': path.replace('\\', '/').split('/')[-1], 'span_s': round(dur, 1), 'face_share': round(face.mean(), 2),
        'two_faces_samples': [round(x, 2) for x in t[faces >= 2]],
        'face_h_median': round(np.nanmedian(fh[face]), 3), 'relative_gaze_share': round(on[face].mean(), 2),
        'down_glance_share': round(down[face].mean(), 2), 'yaw_p5_p95': [round(np.nanpercentile(yaw, 5), 2), round(np.nanpercentile(yaw, 95), 2)],
        'face_edge_energy_median': round(med_sh, 0), 'mouth_edge_energy_median': round(np.nanmedian(msharp), 0),
        'shake_gt6px_share': round(np.mean(np.nan_to_num(shake) > 6), 2), 'hand_near_mouth_share': round(np.mean(hand == 2), 3),
        'teeth_visible_share': round(np.mean(np.nan_to_num(teeth) > 0.15), 2),
        'mouth_open_p50_p95': [round(np.nanpercentile(mo, 50), 3), round(np.nanpercentile(mo, 95), 3)],
        'blinks_per_min': round(np.sum(np.diff(blink.astype(int)) == 1) / dur * 60, 1),
        'lens_green_median': round(np.nanmedian(lg), 1),
        'clean_runs_ge3s': runs, 'clean_total_s': round(sum(b - a for a, b in runs), 1),
    }))
