# Credentials — secure setup

**Never paste keys or tokens into a chat.** Enter them only in the local dashboard: **Setup → Secrets**
(or the Instagram token box in **Publishing**). The browser sends them to `127.0.0.1` with a CSRF token; the server encrypts
them with **Windows DPAPI (CurrentUser)** — only your Windows account can decrypt them — and stores the ciphertext in
`data\secrets\*.secret.json`. Values are never returned by the API, never logged (logs redact key/token patterns),
never included in exports or backups.

To remove a secret: Setup → Secrets → Remove. To disconnect an account: Publishing → Disconnect (YouTube also calls
Google's revoke endpoint; for Instagram also remove the app under Instagram → Settings → Website permissions).

## Anthropic (Claude) — optional AI drafting

1. Create a key at <https://console.anthropic.com/> → API keys. Set a monthly limit there as a second safety net.
2. Setup → Secrets → *Anthropic API key*. Setup → AI → provider **anthropic**.
3. Default model `claude-opus-5-5` at effort *medium* (≈ $0.05–0.15 per script). `claude-sonnet-5-5` and
   `claude-haiku-4-5` are cheaper options. Prices in `config/pricing.json` (from Anthropic's published rates, 2026-09-25 —
   verify at <https://claude.com/pricing>).

## OpenAI-compatible (OpenAI, OpenRouter, Groq, local Ollama/LM Studio)

Setup → AI → provider **openai_compatible**, base URL + model, and input/output prices per million tokens (required so
limits can be enforced; a `127.0.0.1`/`localhost` URL counts as free). Key in Secrets if the provider needs one.
Note: this PC has no discrete GPU, so only very small local models are practical.

## Free AI legs: Groq and Cloudflare Workers AI (added 4 Nov 2026, off by default)

Two more free AIs next to Gemini and OpenRouter. With no key saved nothing changes: the free order stays
`gemini, openrouter`. Once a key is saved, a leg is used in three ways only: you put `groq` and/or `cloudflare` in
**Setup → AI → Free AI order**, you pick them for a public task there, or the leg takes part in **AI compare** (it is
listed there as soon as its key is saved, public tasks only). Both get **public work only** (news and idea summaries, hooks, titles, scripts from public facts), never
your requests, viewers' comments, face/voice data or account data (`src/ai/egress-guard.js`). Both cost $0 in the ledger.
Setup → AI → *Free AI keys* shows each key's status, model and place in the order.

- **Groq.** Make a key at <https://console.groq.com> → API Keys, from an account on the Free plan with no card (Groq cannot tell the app
  which plan a key is on, so the app allows only three models: `openai/gpt-oss-120b` (default), `openai/gpt-oss-20b`,
  `qwen/qwen3.8-27b`). Their rate-limit page lists these three at 30 requests/min, 1,000/day, 8K tokens/min, 200K tokens/day
  each (<https://console.groq.com/docs/rate-limits>). Note: that page does not label the table "Free plan", `qwen3.8-27b` is
  listed under *Preview* models (<https://console.groq.com/docs/models>), and 8K tokens a minute can be smaller than one long script
  call (Groq then refuses it and the next AI answers; not tested against the live service). JSON mode (`response_format`) works on all models
  (<https://console.groq.com/docs/structured-outputs>). Endpoint: `https://api.groq.com/openai/v1` (<https://console.groq.com/docs/openai>).
- **Cloudflare Workers AI.** Needs two Secrets: the *Cloudflare API token* and the *Cloudflare account ID* (32 characters, letters
  a-f and digits; anything else is refused before the token is read). Endpoint
  `https://api.cloudflare.com/client/v4/accounts/<account id>/ai/v1`
  (<https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/>). The free allowance is 10,000 Neurons a day,
  reset at 00:00 UTC (5:30 AM India time); on the Workers Free plan the call fails past it, but a **paid account (Workers Paid, $0.011 per 1,000
  Neurons above the allowance) can still be billed by Cloudflare, so use a Free-plan account without a card**
  (<https://developers.cloudflare.com/workers-ai/platform/pricing/>, error 3036 in <https://developers.cloudflare.com/workers-ai/platform/errors/>).
  Allowed models: `@cf/openai/gpt-oss-120b` (default), `@cf/openai/gpt-oss-20b`, `@cf/meta/llama-3.3-70b-instruct-fp8-fast`.
  The pricing page names eight models that need a paid billing method (kimi-k2.6, kimi-k2.7-code, glm-5.2, glm-5.3,
  glm-5.3-flash and three deepseek-v4 ids); the app refuses those. The app sends `max_tokens` itself because the model pages show a default of 256.
- **When a leg fails.** 429 per minute: the next model, then the next AI; a spent day is shown as "free daily quota used up" with the reset time;
  503 or timeout: the next model; 404: the next model; three faults in 5 minutes pause the leg for 15 minutes (same breaker as the others).
- **Daily budget, below the free allowance.** The app stops a leg for the day at 800 calls or 160K tokens (Groq) or 100 calls or 8,000 Neurons
  (Cloudflare; Neuron rates per model from the pricing page: gpt-oss-120b 31,818 in / 68,182 out per million tokens, gpt-oss-20b 18,182 / 27,273,
  llama-3.3-70b-instruct-fp8-fast 26,668 / 204,805), counted per UTC day in the app's own settings table. The Groq cap covers the whole leg
  (below one model's own allowance), not each model. A day the provider says is spent is remembered too, so nothing is sent until the reset, and
  saving a new key resets the count. Setup → AI shows "Daily limit reached" on that leg. **This keeps the app's use low; it does not make a
  paid account free.** A Groq Developer plan with a card or Cloudflare Workers Paid can still be billed by the provider: use a Free-plan account without a card.
- **Remove or switch off.** Take the id out of the free order, do not pick it for a task, and remove its key in Setup → Secrets (a saved key alone
  already lets it take part in AI compare and be picked for a public task).

## YouTube (Google Cloud OAuth, Desktop app)

1. <https://console.cloud.google.com/> → create a project.
2. **APIs & Services → Library**: enable *YouTube Data API v3* and *YouTube Analytics API*.
3. **OAuth consent screen**: External; add your Google account as a *test user*. Scopes requested by the app:
   `youtube.upload`, `youtube.readonly`, `yt-analytics.readonly` (+ `youtube.force-ssl` if comment features are on).
4. **Credentials → Create credentials → OAuth client ID → Desktop app.** Copy client ID and secret into
   Setup → Secrets (*Google OAuth client ID / secret*).
5. Publishing → **Connect YouTube** → sign in in the new tab. The app uses PKCE and a single-use `state`; the
   callback is `http://127.0.0.1:8787/oauth/youtube/callback` (loopback redirects are accepted for Desktop clients).

Know before you rely on it:
- **Testing mode:** Google expires refresh tokens after **7 days** → reconnect weekly, or publish the consent screen.
- **Unaudited projects** (created after 28 Jul 2020) can only upload **private** videos until they pass the
  *YouTube API Services audit* (<https://support.google.com/youtube/contact/yt_api_form>). The app reports such uploads
  as **uploaded private**, never as published.

## Instagram (Instagram API with Instagram Login)

1. Make your Instagram account **Professional** (Business or Creator). No Facebook Page is needed for this flow.
2. <https://developers.facebook.com/apps> → Create app → use case *Instagram API with Instagram Login*.
3. Add your Instagram account under *Roles → Instagram testers* (accept the invite in Instagram → Settings →
   Website permissions). Development mode is enough for your own account — no App Review.
4. Copy the **Instagram app ID and secret** into Setup → Secrets.
5. Connect, either:
   - **OAuth:** add `http://localhost:8787/oauth/instagram/callback` as a valid OAuth redirect URI, then Publishing →
     *Connect with Instagram login*. Meta may require HTTPS redirect URIs; if it rejects localhost, use:
   - **Pasted token:** App Dashboard → Instagram → *API setup with Instagram login* → *Generate access token* for your
     account → Publishing → *Paste a token*. Long-lived tokens last 60 days; the app refreshes them daily once they
     are ≥ 24 h old, while it is running.

## Facebook Page (Reels and image posts, free)

1. A Facebook **Page** where you are admin or editor (facebook.com/pages/create if you have none). A personal
   profile cannot be posted to through the API.
2. The same Meta app (developers.facebook.com/apps → your app) → *Use cases* → **Add use case** → *Manage everything
   on your Page*. In its permissions make sure these are added: `pages_show_list`, `pages_read_engagement`,
   `pages_manage_posts`, `pages_manage_engagement`, `read_insights`. Development mode is enough for your own Page.
   For Instagram Reels without a temporary link (next section) also add `instagram_basic` and `instagram_content_publish`.
3. *App settings → Basic*: copy the **App ID** and **App secret** into Setup → Secrets → *Facebook app ID* /
   *Facebook app secret* (the Facebook ones, not the Instagram app ID/secret).
4. developers.facebook.com/tools/explorer → *Meta App*: your app → *User or Page*: **Get User Access Token** → tick
   the permissions of step 2 → *Generate Access Token* → when Facebook asks, allow your Page → copy the token.
5. App → Publishing → Facebook Page → **Paste a token** (never paste it in a chat). The app turns it into a Page token
   that does not expire; with several Pages it asks which one.
6. Setup → Publishing → Platforms: add `facebook` so videos can go to the Page too. Image posts get a
   *Publish to Facebook* button on their page once the Page is connected and the mode is *publish_approved*.

### Instagram Reels straight to Meta (once, optional)

Meta takes a Reel as a file, with no public link, only through the Facebook Page. Without these steps everything works as
before (Reels go through a temporary Cloudflare link).

1. **Link the accounts:** facebook.com → your Page → *Settings → Linked accounts → Instagram* → connect the same Instagram
   account the app is connected to. (On the phone: Instagram → *Edit profile → Page*.)
2. **Allow it in the Meta app** (the one whose App ID is saved as *Facebook app ID*): developers.facebook.com/apps → your app →
   *Use cases*. If `instagram_basic` and `instagram_content_publish` are not offered yet, add the Instagram use case and
   choose the set-up **with Facebook login**, then add the two permissions.
3. **Make a new token** (step 4 above) with `instagram_basic` and `instagram_content_publish` ticked as well. When Facebook asks,
   allow your Page **and** your Instagram account. Paste the token in the app as in step 5.
4. Settings → Accounts → Facebook Page now says *Instagram Reels go straight to Meta, no temporary link needed*. If it does not,
   the same line says what is missing.

To disconnect: Publishing → Facebook → Disconnect (deletes the token on this PC); to remove the app's access fully:
Facebook → Settings → Business integrations.

## Telegram — phone review and alerts (free)

1. In Telegram open **@BotFather** → `/newbot` → pick a name → copy the token it shows.
2. Setup → Secrets → *Telegram bot token*.
3. Setup → Review, phone & export → **Pair my phone** → send the 6-digit code to your bot (10 minutes, 5 tries).
To revoke: *Unpair* in the app, and `/revoke` in @BotFather to invalidate the token itself.

## Programs and addresses named on this PC (`data\local-tools.json`)

Some values are never set from the dashboard, because a stolen dashboard session could misuse them. They live in
`data\local-tools.json` (create it with Notepad; JSON, all keys optional; inside JSON every `\` is written `\\`):

```json
{
  "pythonExe": "C:\\Users\\you\\Documents\\AI-PopUp-work\\venv-mp\\Scripts\\python.exe",
  "publicBaseUrl": "https://your-pc.your-tailnet.ts.net:8443",
  "piperExe": "",
  "piperModel": ""
}
```

- `pythonExe`: a Python with `mediapipe` and `opencv-python`. Studio → Cover uses it to find your best frames and
  refine the cut-out (everything stays on this PC).
- `publicBaseUrl`: a plain `https://host[:port]` address of your own tunnel pointed **only** at the share port 8788
  (e.g. `tailscale funnel --bg --https=8443 8788`). Optional: without it, image posts and your chosen Reel cover go
  through the temporary Cloudflare link the app opens per publish step (below). Needed for Instagram's `public_url`
  upload method. The share port then opens within a minute.
- `cloudflaredExe`: another location of the same pinned cloudflared build (the app runs only that build: it checks the
  SHA-256 before every start), if you do not use the copy `scripts\get-cloudflared.ps1` puts in
  `data\tools\cloudflared\` (that script is the one-time setup for publishing image posts from the app; free, no
  Cloudflare account).
- `piperExe` / `piperModel`: the Piper voice, if you use it.

## YouTube Data API key — demand and competitor watch (free)

Google Cloud Console (the same project as YouTube, or a new one) → *APIs & Services → Library* → enable
*YouTube Data API v3* → *Credentials → Create credentials → API key*. Restrict it to that API. Paste it in Setup →
Secrets → *YouTube Data API key*. It reads public data only — it cannot touch your channel.

## Pexels — free stock clips

Create a free account at <https://www.pexels.com/api/> → *Your API key* → Setup → Secrets → *Pexels API key*.
Limits: 200 requests/hour, 20,000/month. Pexels asks API users to show a prominent link to Pexels; the app adds
"Stock video: Pexels (pexels.com) — names" to the descriptions automatically.

## OpenAI images (optional, paid)

Setup → Secrets → *OpenAI API key for image generation* (or the OpenAI-compatible key is reused). The price used for the
budget gate is `image_generation.perImage` in `config/pricing.json` (GPT Image 2, portrait, medium: $0.041, checked
2026-10-02 — re-check it; set it to `null` to block generation). Every image counts against the daily/monthly budget.

## ElevenLabs / OpenAI voices (optional, paid)

Key in Secrets, voice settings in Setup → Production & voice, and a per-character price in `config/pricing.json`.
Only use cloned voices with documented consent.
