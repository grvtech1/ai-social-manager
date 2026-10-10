# The dashboard on your phone (no cable)

The app stays bound to `127.0.0.1` on the laptop. **Tailscale** (free) makes a private network of
only your own devices and gives the laptop an HTTPS address such as
`https://laptop.tail1234.ts.net`. `tailscale serve` forwards that address to the app. Nothing is
opened on the home Wi-Fi, and it also works away from home. Because the address is real HTTPS,
the phone's browser allows the camera and microphone, so you can record with the script on screen.

## One-time setup (about 10 minutes)

1. **Laptop:** install Tailscale from <https://tailscale.com/download> and sign in (Google account is fine).
2. **Phone:** Play Store → Tailscale → sign in with the same account → Connect.
3. **Browser:** <https://login.tailscale.com/admin/dns> → turn on **MagicDNS** → **HTTPS Certificates → Enable**.
   Optional: in the Machines list, rename the laptop to something short (e.g. `laptop`), so the address is easy to type.
4. **Dashboard (laptop):** Setup → **Phone (no cable)** → **Turn phone access on**.
5. **Pair the phone:** press **Pair a phone**. On the phone open the address shown (Chrome) and type the
   8-letter code. It works once, for 10 minutes. Then Chrome menu → **Add to Home screen**.

## What a paired phone can and cannot do

- **Can:** everything you review and make: content, approvals, the recorder with the script on
  screen (front camera, screen kept on, upload progress), the teleprompter (buttons for back, text
  size and close), publishing you would press on the laptop.
- **Cannot:** change secrets, settings, account connections, Telegram or research sources, make
  or restore backups (or run ops jobs), delete recordings, pair other phones, or stop the app.
  Do those on the laptop: none of them may outlive removing a lost phone.
- **Lost phone:** Setup → Phone → Remove. Its key stops working at once. A phone that is not used
  for 90 days must be paired again.

## How it is protected

- The laptop session key never opens the phone address, and the phone key never opens `127.0.0.1`.
- Only a SHA-256 hash of each phone key is stored (`data/phone-devices.json`); the key lives in an
  `HttpOnly; Secure; SameSite=Strict` cookie on the phone.
- The pairing code is single use, lasts 10 minutes and dies after 5 wrong tries.
- When Tailscale reports who is connecting (`Tailscale-User-Login`), the phone key only works for
  the Tailscale user it was paired by.
- Writes from the phone need the page's CSRF token and the phone address as `Origin` (always).
- A forwarded request (`X-Forwarded-For`, Tailscale headers) is never treated as the laptop, whatever
  `Host` it names.
- The pairing form has its own limit (10 tries a minute); Emergency stop is never rate-limited.
- The forwarding exists only while the app runs: the app turns it on after it starts listening and
  off when it stops or crashes, so nobody else on this PC can receive the phone's traffic on 8787.

## Recording quality

For the sharpest footage (and for avatar training data), the phone's own Camera app is still best
(portrait, 1080p, 30 fps), with the teleprompter on the laptop next to the lens; upload the file
afterwards. The in-browser recorder is the quick path: WebM at about 8 Mbit/s from the front camera.

## Troubleshooting

| What you see | Fix |
|---|---|
| "Turn phone access on" is greyed out | Tailscale not connected on the laptop, or HTTPS Certificates not enabled (step 3). Press Refresh. |
| The phone shows "This site can't be reached" | Tailscale on the phone is off: open it and Connect. |
| The phone shows the pairing page again | It was removed, or not used for 90 days: pair it again. |
| "Do this on the laptop" | That action is laptop-only on purpose (see above). |
| Upload stops | Keep the recorder page open until it says Uploaded; Wi-Fi sleep can drop it. |

To switch it off: Setup → Phone → **Turn phone access off** (runs `tailscale serve --https=443 off`
and remembers the choice; while it is on, the app re-applies it at every start).
