---
name: screen-demo-prep
description: Prepare the creator's phone or laptop screen recording for a demo point — check what it really shows, cut out private parts (home screen, chat history, account/plan, notifications), trim to the useful action, and attach it to the right point. Use when a screen recording arrives or a demo point needs one.
---

# Screen recording for a demo point

A demo point always shows the real screen (QC `demo.real`). A phone recording plays in the clip half under his face.
- It is width-filled automatically (`autozoom.js`), and while typing it follows the text, not the keyboard.
- It should only contain what the point says.

## 0. Machine first look (uploads frames, so it needs his go)
- Look at the contact sheet locally first (step 1). Cut the clearly private parts before any upload.
- Then, with his go (private Kaggle dataset; dataset and notebook deleted and checked; about 5 min + 2 s a frame):
```
node scripts/creator/inspect.mjs --out <work>/inspect --screen screen.mp4
```
- Nemotron names the screen at every sampled second and marks the private stretches.
  - Unanswered or unparsed seconds show as UNKNOWN, and the file stays NEEDS-REVIEW.
  - It samples 1 frame a second, so a notification shorter than that can be missed: watch the clip once.
- The private text it read stays in `inspect-<run>.json`, not printed. In its trial it found his name, his plan and his work email in a notification.
- It misses chat titles inside a list, which is why a chat list is always cut whole.

## 1. Watch it at 1 fps (contact sheet) and write down the seconds of:
- **Private, cut it:**
  - the home screen and app icons
  - the chat history list
  - the profile with his name and plan ("Plus" contradicts "free plan mein bhi")
  - the notification shade
  - other apps
- **Useful, keep it:**
  - the menu path (e.g. Settings → Personalization → Custom instructions)
  - the typing
  - the result
- **Facts:** the real UI decides the script. Once the script said "Customization on karo" and no such toggle existed. Fix the script or the cut, never show something different from what is said.

## 2. Cut one clip per demo point (no sound needed)
```
ffmpeg -ss <start> -to <end> -i screen.mp4 -an -c:v libx264 -crf 16 -pix_fmt yuv420p -r 30 point3.mp4
```
- **Typing:**
  - End the clip when the text is complete. A shorter clip holds its last frame (the typed text stays readable).
  - Cut before the keyboard is closed and re-opened: the text box jumps and the view loses it.
- **Scrolling:** keep only the scroll that lands on the target.

## 3. Attach it
- Upload with `POST /api/assets?kind=screen_recording&usage_rights=owned&content_id=<id>`.
- Then attach it with `POST /api/content/<id>/clips {sceneId, kind:'recording', assetId}`.
- One recording per demo point. The point's visual becomes "Real screen recording", with the source line from the package.

## 4. Check in the review
- Full-size frames: the UI text must be readable on a phone. A tall recording shown whole in the wide box is unreadable.
- The view must sit on the action: the box being typed in, the toggle being switched.
