"""The app's one fixed entry to the sound engine for a 3D repair shot (src/reels/shot-sound-producer.js starts it; nothing else does).
Reads ONE small JSON object from stdin: {"engineDir": <folder with audio_receipt.py>, "outDir": <empty folder>, "events": {durationS, cues, dropped, kenney_sfx_root?}}
and runs audio_receipt.render_events on it. Prints one line, `SHOTSOUND {json}`, on success; any failure prints `SHOTSOUND-ERROR <kind>` and exits 1.
Run as: python -I -X utf8 shot-sound-bridge.py  (-I keeps the current folder and the user's site folders off the import path)."""
import json
import sys

sys.dont_write_bytecode = True            # before any import of the engine: it must not write __pycache__ into the work folder
MAX_INPUT = 16 * 1024


def main():
    raw = sys.stdin.buffer.read(MAX_INPUT + 1)
    if len(raw) > MAX_INPUT:
        print('SHOTSOUND-ERROR input_too_big')
        return 1
    try:
        job = json.loads(raw.decode('utf-8'))
        engine_dir, out_dir, events = job['engineDir'], job['outDir'], job['events']
    except (ValueError, KeyError, TypeError):
        print('SHOTSOUND-ERROR bad_input')
        return 1
    sys.path.insert(0, engine_dir)
    try:
        import audio_receipt                  # noqa: E402  (the engine copy named by the app; its own imports find argon-reel/audio)
        receipt = audio_receipt.render_events(events, out_dir)
        print('SHOTSOUND ' + json.dumps({'receiptSha256': audio_receipt.receipt_sha256(receipt), 'events': len(receipt['events'])}))
    except Exception as err:                  # the kind only: no text of the engine reaches the app's log or screen
        print('SHOTSOUND-ERROR ' + type(err).__name__[:40])
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
