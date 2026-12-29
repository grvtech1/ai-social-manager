# Look test: a studio backdrop and a new T-shirt colour on real footage, with his face, skin,
# hair and hands left as the original pixels (the 6 Oct studio failed by regrading him).
#   python -I look_test.py <video> <backdrop.png> <out.mp4> [--from F --to F] [--shirt navy|black|olive|grey|none]
# Per frame: MODNet matte (shortest edge 512) → guided-filter refinement on the full frame (the
# matte follows real hair and shoulder edges) → light temporal smoothing. Backdrop: cover-scaled,
# blurred like a wall a few metres behind, its colour moved toward his room's light, a subtle
# "AI PopUp" neon sign, camera grain matched to the footage, a soft shadow behind him, and a
# little of the backdrop's light wrapped onto his outline. T-shirt: only the plain red cloth
# below his chin is recoloured in Lab, keeping its folds.
import argparse
import os
import subprocess

import cv2
import mediapipe as mp
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ap = argparse.ArgumentParser()
ap.add_argument('video')
ap.add_argument('backdrop')
ap.add_argument('out')
ap.add_argument('--from', dest='first', type=int, default=0)
ap.add_argument('--to', dest='last', type=int, default=210)
ap.add_argument('--shirt', default='none')  # the mask is for the old crimson tee; recolour only when asked
ap.add_argument('--masks', action='store_true')
args = ap.parse_args()

APP_DIR = os.environ.get('AIPOP_APP_DIR') or os.path.expanduser('~/Documents/ai-social-manager')  # as scripts/owner-paths.mjs
MODEL = APP_DIR + '/data/models/Xenova/modnet/onnx/model.onnx'
SHIRTS = {  # target Lab (OpenCV scale: a, b around 128) and lightness factor
    'navy': (133, 104, 0.55), 'black': (128, 127, 0.32), 'olive': (122, 150, 0.80), 'grey': (128, 128, 1.05),
}
CYAN = (238, 211, 34)  # BGR of the brand accent #22d3ee
session = ort.InferenceSession(MODEL, providers=['CPUExecutionProvider'])


def modnet(frame):
    h, w = frame.shape[:2]
    s = 512 / min(h, w)
    nh, nw = int(round(h * s / 32) * 32), int(round(w * s / 32) * 32)
    x = cv2.resize(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB), (nw, nh), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    x = ((x - 0.5) / 0.5).transpose(2, 0, 1)[None]
    a = session.run(None, {'input': x})[0][0, 0]
    return cv2.resize(a, (w, h), interpolation=cv2.INTER_LINEAR)


def guided(I, p, r=10, eps=2e-3):
    mean = lambda x: cv2.boxFilter(x, -1, (r, r))
    mI, mp_ = mean(I), mean(p)
    a = (mean(I * p) - mI * mp_) / (mean(I * I) - mI * mI + eps)
    b = mp_ - a * mI
    return np.clip(mean(a) * I + mean(b), 0, 1)


def prepare_backdrop(path, room_lab, size):
    W, H = size
    img = cv2.imread(path)
    s = max(W / img.shape[1], H / img.shape[0])
    img = cv2.resize(img, (int(img.shape[1] * s + 0.5), int(img.shape[0] * s + 0.5)), interpolation=cv2.INTER_AREA)
    y0, x0 = (img.shape[0] - H) // 2, (img.shape[1] - W) // 2
    img = img[y0:y0 + H, x0:x0 + W]
    img = cv2.GaussianBlur(img, (0, 0), 3.0)  # a wall a few metres behind, on a phone lens
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB).astype(np.float32)
    m = lab.reshape(-1, 3).mean(axis=0)
    # The studio is a little darker than his room (he stays the brightest thing), its white balance
    # halfway to his room's light so the two look lit by the same day.
    lab[..., 0] *= (room_lab[0] * 0.78) / max(m[0], 1)
    lab[..., 1] += (room_lab[1] - m[1]) * 0.5
    lab[..., 2] += (room_lab[2] - m[2]) * 0.5
    img = cv2.cvtColor(np.clip(lab, 0, 255).astype(np.uint8), cv2.COLOR_LAB2BGR)
    return add_sign(img)


def add_sign(img):
    # "AI PopUp" as a soft neon sign on the wall, upper right, above head height, slightly out of focus.
    H, W = img.shape[:2]
    layer = Image.new('L', (W, H), 0)
    d = ImageDraw.Draw(layer)
    try:
        font = ImageFont.truetype('C:/Windows/Fonts/segoeuib.ttf', 74)
    except OSError:
        font = ImageFont.load_default()
    text = 'AI PopUp'
    tw = d.textlength(text, font=font)
    x, y = W - tw - 70, 250
    d.text((x, y), text, fill=255, font=font)
    core = np.asarray(layer.filter(ImageFilter.GaussianBlur(1.2)), np.float32) / 255
    glow = np.asarray(layer.filter(ImageFilter.GaussianBlur(14)), np.float32) / 255
    out = img.astype(np.float32)
    colour = np.array(CYAN, np.float32)
    out = out * (1 - 0.55 * glow[..., None]) + colour * 0.55 * glow[..., None]
    out = out * (1 - 0.85 * core[..., None]) + (0.35 * colour + 0.65 * 255) * 0.85 * core[..., None]
    return np.clip(out, 0, 255).astype(np.uint8)


FACE_OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]
FINGERS = [[0, 1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]]


def shirt_mask(frame, alpha, face_lm, hand_lms):
    # The tee is a deep crimson (hue 170-175, saturation ~200); his skin is orange-brown with less
    # saturation. Face (oval, grown) and hands (MediaPipe) are cut out of the mask explicitly.
    H, W = frame.shape[:2]
    hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
    h, s, v = hsv[..., 0].astype(int), hsv[..., 1], hsv[..., 2]
    cloth = (((h >= 163) & (h <= 179)) | (h <= 1)) & (s >= 150) & (v >= 35)
    m = (cloth & (alpha > 0.5)).astype(np.uint8)
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((15, 15), np.uint8))
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    keep = np.ones((H, W), np.uint8)
    if face_lm is not None:
        pts = np.array([[face_lm[i].x * W, face_lm[i].y * H] for i in FACE_OVAL], np.int32)
        cv2.fillPoly(keep, [pts], 0)
        keep = cv2.erode(keep, np.ones((31, 31), np.uint8))
    for hl in hand_lms or []:
        p = np.array([[q.x * W, q.y * H] for q in hl.landmark], np.float32)
        width = max(10, int(np.linalg.norm(p[5] - p[9]) * 1.0))
        cv2.fillPoly(keep, [p[[0, 1, 5, 9, 13, 17]].astype(np.int32)], 0)
        for chain in FINGERS:
            for a, b in zip(chain, chain[1:]):
                cv2.line(keep, tuple(p[a].astype(int)), tuple(p[b].astype(int)), 0, width)
    m = m * keep
    # Only the big pieces of cloth (no stray red pixels on skin or lips).
    count, labels, st, _ = cv2.connectedComponentsWithStats(m, 8)
    big = np.zeros_like(m)
    for i in range(1, count):
        if st[i, cv2.CC_STAT_AREA] > 4000:
            big[labels == i] = 1
    # Grown by 2 px so the cloth's own edge pixels change too (else a thin red outline stays).
    big = cv2.dilate(big, np.ones((5, 5), np.uint8)) * keep
    return cv2.GaussianBlur(big.astype(np.float32), (0, 0), 1.5)


def recolour(frame, mask, target, ref):
    a_t, b_t, k = target
    lab = cv2.cvtColor(frame, cv2.COLOR_BGR2LAB).astype(np.float32)
    L = lab[..., 0]
    new = lab.copy()
    new[..., 0] = np.clip(ref * k + (L - ref) * (0.75 + 0.25 * k), 0, 255)  # folds kept, contrast scaled with the colour
    new[..., 1] = a_t + (lab[..., 1] - lab[..., 1][mask > 0.5].mean()) * 0.25 if (mask > 0.5).any() else a_t
    new[..., 2] = b_t + (lab[..., 2] - lab[..., 2][mask > 0.5].mean()) * 0.25 if (mask > 0.5).any() else b_t
    out = cv2.cvtColor(np.clip(new, 0, 255).astype(np.uint8), cv2.COLOR_LAB2BGR).astype(np.float32)
    return mask[..., None] * out + (1 - mask[..., None]) * frame.astype(np.float32)


cap = cv2.VideoCapture(args.video)
fps = cap.get(cv2.CAP_PROP_FPS)
W, H = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
cap.set(cv2.CAP_PROP_POS_FRAMES, args.first)
face = mp.solutions.face_mesh.FaceMesh(static_image_mode=False)
hands = mp.solutions.hands.Hands(static_image_mode=False, max_num_hands=2, min_detection_confidence=0.4)
n = args.last - args.first + 1
start = args.first / fps
enc = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-s', f'{W}x{H}', '-r', str(fps), '-i', '-',
                        '-ss', f'{start:.3f}', '-t', f'{n / fps:.3f}', '-i', args.video, '-map', '0:v', '-map', '1:a?', '-c:v', 'libx264', '-preset', 'slow',
                        '-crf', '14', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-shortest', args.out], stdin=subprocess.PIPE)
backdrop = None
prev = None
shirt_ref = None
noise_sigma = 2.0
rng = np.random.default_rng(3)
for i in range(n):
    ok, f = cap.read()
    if not ok:
        break
    gray = cv2.cvtColor(f, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
    a = guided(gray, modnet(f))
    a = a if prev is None else 0.7 * a + 0.3 * prev
    prev = a
    if backdrop is None:
        room = cv2.cvtColor(f, cv2.COLOR_BGR2LAB).astype(np.float32)[a < 0.05].mean(axis=0)
        wall = gray[a < 0.02] * 255
        noise_sigma = float(np.clip(np.std(cv2.GaussianBlur(gray, (0, 0), 1.5) * 255 - gray * 255), 1.0, 4.0))
        backdrop = prepare_backdrop(args.backdrop, room, (W, H)).astype(np.float32)
    rgb = cv2.cvtColor(f, cv2.COLOR_BGR2RGB)
    lm = face.process(rgb)
    face_lm = lm.multi_face_landmarks[0].landmark if lm.multi_face_landmarks else None
    hand_lms = hands.process(rgb).multi_hand_landmarks
    if face_lm is not None:
        # 7 Oct 2026 review: the matte dipped to 0.93 beside his mouth at 1.5 s (head turned), so the
        # light wrap lifted lip and cheek pixels by up to 8 % of the backdrop's brightness. Inside
        # his face (the oval shrunk 12 px, so hair and ear edges keep their soft matte) he is
        # always fully in front: no backdrop, no wrap on his face.
        oval = np.array([[face_lm[j].x * W, face_lm[j].y * H] for j in FACE_OVAL], np.int32)
        inside = np.zeros((H, W), np.uint8)
        cv2.fillPoly(inside, [oval], 1)
        inside = cv2.GaussianBlur(cv2.erode(inside, np.ones((25, 25), np.uint8)).astype(np.float32), (0, 0), 4)
        a = np.maximum(a, inside)
    fg = f.astype(np.float32)
    if args.shirt != 'none':
        m = shirt_mask(f, a, face_lm, hand_lms)
        if args.masks:
            cv2.imwrite(f'mask{i}.png', (m * 255).astype(np.uint8))
        if shirt_ref is None and (m > 0.5).any():
            shirt_ref = float(cv2.cvtColor(f, cv2.COLOR_BGR2LAB)[..., 0][m > 0.5].mean())
        if shirt_ref is not None:
            fg = recolour(f, m, SHIRTS[args.shirt], shirt_ref)
    # Soft shadow of him on the wall (light from the front-left), then camera grain on the backdrop.
    shadow = cv2.GaussianBlur(np.roll(np.roll(a, 18, axis=1), 26, axis=0), (0, 0), 28) * 0.16
    bg = backdrop * (1 - shadow[..., None]) + rng.normal(0, noise_sigma, (H, W, 1)).astype(np.float32)
    out = a[..., None] * fg + (1 - a[..., None]) * bg
    wrap = np.clip(a * (1 - a) * 4, 0, 1)[..., None] * 0.3
    out = out * (1 - wrap) + cv2.GaussianBlur(bg, (0, 0), 10) * wrap
    enc.stdin.write(np.clip(out, 0, 255).astype(np.uint8).tobytes())
enc.stdin.close()
enc.wait()
print('done', n, 'frames; grain sigma', round(noise_sigma, 2), '; shirt L', shirt_ref)
