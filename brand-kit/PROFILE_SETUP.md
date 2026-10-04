# AI PopUp: Instagram + YouTube setup

Files in this folder. The **live logo (since 2026-10-02) is the cloud design in `cloud/`**: the user's own concept, refined as a vector. "AI" is black on white; "PopUp" is white inside a black cloud, which is both the "pop" bubble and the channel's Cloud topic.

- `cloud/profile-1080.png`: profile picture for YouTube and Instagram (stacked, fits the round crop, readable at 40 px).
- `cloud/youtube-banner-2560x1440.png`: YouTube banner (white; logo and tagline inside the strip every device shows).
- `cloud/logo-ai-popup-cloud-light.png` / `-dark.png`: logo for light / dark backgrounds (the dark one has a thin white outline).
- Earlier versions, kept for reference: `profile-1080.png` and `youtube-banner-2560x1440.png` (sticker design, never published), `*-v1.png` (first bubble design), and `p-logo-*-backup.png` (the "P" logo that was live before).

Handle on both platforms: **aipop_up**. It was free on YouTube on 2026-10-02 (`@aipopup` belongs to another channel).

Never type a password or login code into a chat, including this one. Set up 2-step verification on both
accounts (steps below).

---

## 1. YouTube channel (about 10 min, on the computer)

> Full version, with every Studio setting, playlists, the upload routine and the business side (earning, AdSense,
> tax, sponsors, copyright): **`YOUTUBE_CHANNEL_PLAYBOOK.md`** in this folder. The steps below are the short version.

1. Sign in at youtube.com with the Google account you want to own the channel.
2. Go to **youtube.com/account → "Add or manage your channel(s)" → "Create a channel"**.
   This creates a channel with its own name, and you can add a manager later without sharing your password.
3. **Name:** `AI PopUp` · **Handle:** `@aipop_up`.
4. **YouTube Studio → Customization**:
   - **Profile picture:** upload `profile-1080.png`.
   - **Banner image:** upload `youtube-banner-2560x1440.png`.
   - **Description:** paste the text below.
   - **Links:** add Instagram, `https://www.instagram.com/aipop_up`.
5. **YouTube Studio → Settings**:
   - **Channel → Basic info:** Country **India**. Keywords: paste the list below.
   - **Channel → Advanced settings:** Audience **"No, set this channel as not made for kids"**.
   - **Upload defaults:** Category **Education**, Video language **Hindi**.
6. **youtube.com/verify:** phone verification. This unlocks custom thumbnails and longer videos.
7. **Google Account → Security → 2-Step Verification:** turn it on (an authenticator app is best).

**Description** (paste as is):

```
AI PopUp: AI aur Tech, simple Hinglish mein.
Ek concept. Seedha samajh.

Yahan milega:
• AI & Tech info: naye AI tools, updates aur kaam ki tech knowledge, sirf verified sources se.
• Tech workarounds: roz ki tech problems ke practical fixes, shortcuts aur smart tricks.
• Tech teaching: tech concepts step by step, clear examples aur real demos ke saath.

Har claim ka source link video description mein. Hype nahi, kaam ki baat.

Students, working professionals aur developers ke liye.
Next kya samajhna hai? Comments mein batao.
Instagram: @aipop_up
```

**Keywords:**

```
AI, AI tools, ChatGPT, Claude, Gemini, AI news, AI in Hindi, tech tips, tech tricks, tech hacks, tech in Hindi, tech in Hinglish, tech tutorial, how to fix, learn technology, Hinglish
```

---

## 2. Instagram account (about 10 min, on the phone)

1. Instagram app → your profile → tap your username at the top → **Add account → Create new account**.
   - Username: `aipop_up`.
   - Use an email you check. A separate one for the channel is best.
2. **Switch to professional:** ☰ (menu) → **Account type and tools → Switch to professional account → Creator**.
   - Category: **Education** (or Digital creator).
   - Choose **Creator**, not Business. Creator accounts keep the full music library for Reels.
   - Both account types work with this app's Instagram connection later, and no Facebook Page is needed.
3. **Edit profile:**
   - **Photo:** `cloud/profile-1080.png` (send it to your phone, e.g. via WhatsApp to yourself or Google Drive).
   - **Name:** `AI PopUp | AI & Tech`
   - **Bio:** paste the text below.
   - **Links → Add external link:** `https://www.youtube.com/@aipop_up`
4. **2-step verification:** ☰ → **Accounts Center → Password and security → Two-factor authentication** → authenticator app.

**Bio** (paste as is):

```
AI aur Tech, simple Hinglish mein 💡
Tech info · workarounds · teaching. No hype.
👇 Shorts on YouTube
```

---

## 3. Before the first post

- **Your first videos should be in your own voice.** The four samples waiting for review use the built-in Kokoro voice, and Human-only QC blocks them. Record your voice for them first.
- **Have 3 videos ready before you go public**, so a new visitor sees more than one post.
- **No API connection is needed to start.** The app exports each video with its title, description, caption and
  hashtags. Upload in the YouTube app or Studio (vertical, up to 3 minutes is a Short) and in the Instagram app. Both
  apps can schedule a post for later. The automatic API connection can come later (`docs/CREDENTIALS.md`). Until
  Google audits your API project, YouTube API uploads stay private, so native upload is better at the start.
- **AI label:** if a video ever uses AI voice, AI images or an AI avatar, the app tells you which AI label to switch on when you upload. Never skip it.
