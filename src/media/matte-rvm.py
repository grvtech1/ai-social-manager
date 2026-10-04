# Full-resolution, video-aware cut-out (RobustVideoMatting, resnet50) for a machine with a GPU
# (the cloud render; on a CPU it works but is slow). It speaks the same protocol as
# matte-worker.mjs: a JSON request on stdin, JSON-line events on stdout (loaded, progress, done,
# error). The matte is written as FFV1 gray at the clip's own size and 30 fps, with the same light
# measurements (how bright you are, how bright the room is, your tones) the studio match uses.
# RobustVideoMatting is GPL-3.0; it is downloaded at run time (torch.hub) and only used as a tool.
import json
import re
import subprocess
import sys
import time


def say(obj):
    print(json.dumps(obj), flush=True)


def main():
    req = json.load(sys.stdin)
    width, height, fps = int(req['width']), int(req['height']), int(req['fps'])
    pre = req.get('prefilter')
    if pre is not None and (not isinstance(pre, str) or not re.match(r'^[a-z]', pre)):
        raise ValueError('prefilter must be an FFmpeg filter string')
    t0 = time.time()
    import torch
    import torch.nn.functional as F

    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    model = torch.hub.load('PeterL1n/RobustVideoMatting', 'resnet50', trust_repo=True).eval().to(device)
    say({'event': 'loaded', 'ms': round((time.time() - t0) * 1000), 'device': device})

    # The model looks at a smaller copy for the shape and refines the edge at full size:
    # 0.25 suits HD and portrait 1080x1920, 0.125 suits 4K.
    ratio = 1.0 if max(width, height) <= 512 else 0.25 if max(width, height) <= 2200 else 0.125
    chain = f'fps={fps},scale={width}:{height}:flags=area'
    if pre:
        chain += f':out_color_matrix=bt709:out_range=tv,format=yuv444p,{pre}'
    ff = req['ffmpeg']
    dec = subprocess.Popen([ff, '-hide_banner', '-nostdin', '-v', 'error', '-i', req['video'], '-vf', f'{chain},format=rgb24', '-f', 'rawvideo', 'pipe:1'], stdout=subprocess.PIPE)
    enc = subprocess.Popen([ff, '-hide_banner', '-nostdin', '-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', f'{width}x{height}', '-r', str(fps), '-i', 'pipe:0', '-c:v', 'ffv1', req['out']], stdin=subprocess.PIPE)

    frame_bytes = width * height * 3
    rec = [None] * 4
    frames = 0
    you_sum = you_n = room_sum = room_n = 0.0
    tones = torch.zeros(256, dtype=torch.long, device=device)
    with torch.inference_mode():
        while True:
            buf = dec.stdout.read(frame_bytes)
            if len(buf) < frame_bytes:
                break
            rgb = torch.frombuffer(bytearray(buf), dtype=torch.uint8).to(device).view(height, width, 3).permute(2, 0, 1)[None].float().div_(255)
            _, pha, *rec = model(rgb, *rec, downsample_ratio=ratio)
            enc.stdin.write(pha[0, 0].mul(255).round_().clamp_(0, 255).to(torch.uint8).cpu().numpy().tobytes())
            # Every 5th frame, measured at the CPU cut-out's size (256x448) so the numbers mean the
            # same: you = sure foreground, room = sure background.
            if frames % 5 == 0:
                a = F.interpolate(pha, size=(448, 256), mode='area')[0, 0] * 255
                small = F.interpolate(rgb, size=(448, 256), mode='area')[0] * 255
                luma = 0.2126 * small[0] + 0.7152 * small[1] + 0.0722 * small[2]
                you, room = a >= 230, a <= 25
                you_sum += float(luma[you].sum())
                you_n += float(you.sum())
                room_sum += float(luma[room].sum())
                room_n += float(room.sum())
                tones += torch.bincount(luma[you].round().clamp(0, 255).long(), minlength=256)
            frames += 1
            if frames % 30 == 0:
                say({'event': 'progress', 'frames': frames})
    enc.stdin.close()
    if enc.wait() != 0 or dec.wait() != 0:
        raise RuntimeError(f'FFmpeg stopped (decoder {dec.returncode}, encoder {enc.returncode})')
    if frames == 0:
        raise RuntimeError('no frames were read from the clip')

    counts = tones.cpu().tolist()

    def tone_at(q):
        want, seen = you_n * q, 0
        for v, c in enumerate(counts):
            seen += c
            if seen >= want:
                return v
        return 255

    say({
        'event': 'done',
        'frames': frames,
        'ms': round((time.time() - t0) * 1000),
        'engine': 'rvm-resnet50',
        'youLuma': round(you_sum / you_n) if you_n else None,
        'roomLuma': round(room_sum / room_n) if room_n else None,
        'youTones': {'shadows': tone_at(0.05), 'mids': tone_at(0.5), 'highlights': tone_at(0.95)} if you_n else None,
    })


try:
    main()
except Exception as e:  # reported on the protocol; the app then uses the CPU cut-out instead
    say({'event': 'error', 'message': f'{type(e).__name__}: {e}'[:500]})
    sys.exit(1)
