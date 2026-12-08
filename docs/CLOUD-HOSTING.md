# Free 24/7 Cloud Hosting Guide (Oracle Cloud Always Free + Cloudflare Tunnel)

Run **AI Social Manager** 24/7 on a free Linux VM with persistent SQLite + media storage, HTTPS dashboard login, optional Cloudflare Access edge SSO, real HTTPS OAuth callbacks, and free Kaggle T4 GPU rendering (`docs/CLOUD.md`).

> [!IMPORTANT]
> Keep `ASM_PUBLIC_ORIGIN` and `ASM_PASSWORD_HASH` unset on your Windows laptop. Cloud mode is opt-in and activates only when those environment variables are configured.

## Architecture on Oracle Cloud + Cloudflare (₹0 / month)

```text
Your Browser (Phone / PC)
   │  HTTPS (Cloudflare Edge + Optional Cloudflare Access SSO)
   ▼
Cloudflare Tunnel (cloudflared sidecar container — zero open VM firewall ports)
   │  HTTP over internal Docker network -> Host: studio.yourdomain.com
   ▼
app container (Node 24 + node:sqlite + FFmpeg + Chromium + Kokoro TTS)
   ├── Dashboard & API (:8787) — locked by App Password (scrypt) + CSRF + Origin + Access JWT
   ├── Optional Share Port (:8788) — only `/share/<40-char-token>` for Instagram `public_url`
   ├── Persistent /data volume -> app.db, media/, uploads/, exports/, backups/, secrets/.keyfile
   └── Kaggle T4 GPU worker (via `kaggle_api_token` in Settings → Secrets)
```

Why this works when serverless / sleeping PaaS hosts do not:
- **Persistent Block Storage:** Oracle Cloud Always Free includes up to 200 GB of block storage so `data/app.db` (SQLite WAL), uploaded footage, renders, and scheduled posts survive restarts cleanly.
- **24/7 Scheduler:** Scheduled publishing, Analytics metric checks, Telegram review alerts, and Instagram 60-day token renewal run continuously even when your laptop is shut down.
- **Zero Open Inbound Ports:** `docker-compose.yml` binds `8787` to `127.0.0.1` only. All external traffic arrives through your outbound Cloudflare Tunnel.

---

## Step 1: Provision an Oracle Cloud Always Free VM

1. Create an **Oracle Cloud Infrastructure (OCI)** Free Tier account (note: Oracle verifies identity with a payment card during signup; stay strictly inside Always Free shapes/limits so monthly spend remains `$0`).
2. Launch an **Ubuntu 24.04** compute instance using an **Always Free** shape:
   - Recommended: **VM.Standard.A1.Flex** (Ampere ARM64 — e.g. 2 OCPUs, 12 GB RAM, 50–100 GB Always Free Boot Volume).
   - Fallback if your region shows "Out of host capacity" for A1: retry another Availability Domain or start on Micro while keeping heavy renders offloaded to Kaggle.
3. Keep Oracle's Virtual Cloud Network firewall closed (SSH port 22 only; **do not** open 8787, 80, or 443 to `0.0.0.0/0`).

SSH into the VM and install Docker Engine + Docker Compose plugin:
```bash
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 git
sudo usermod -aG docker $USER
# Log out and back in so group membership takes effect
```

---

## Step 2: Configure Cloudflare Zero Trust Tunnel & Access (Free)

1. Add a domain to **Cloudflare** (Free plan).
2. In **Zero Trust → Networks → Tunnels → Create a tunnel** (`Cloudflared`):
   - Copy the tunnel token (`CF_TUNNEL_TOKEN`).
   - Add **Public Hostname** #1 (dashboard):
     - Domain: `studio.yourdomain.com`
     - Service Type: `HTTP`, URL: `app:8787`
   - *(Optional)* Add **Public Hostname** #2 ONLY if your Instagram account requires `public_url` instead of `resumable` uploads:
     - Domain: `media.yourdomain.com`
     - Service Type: `HTTP`, URL: `app:8788`
     - Do **not** put Cloudflare Access in front of `media.yourdomain.com` (Meta's servers fetch those one-time `/share/<token>` URLs directly).
3. *(Recommended)* In **Zero Trust → Access → Applications → Add an application (Self-hosted)**:
   - Protect `studio.yourdomain.com` with an Allow policy restricted strictly to your own email / Google sign-in.
   - Note the **Team Domain** (`<team>.cloudflareaccess.com`) and **Application Audience (AUD) Tag** (`ASM_CF_ACCESS_TEAM` and `ASM_CF_ACCESS_AUD`) so the Node app also cryptographically verifies Cloudflare's signed `Cf-Access-Jwt-Assertion` JWT.

---

## Step 3: Deploy & Set Cloud Password

Clone the repository onto the VM and generate your strong cloud password hash (`scrypt`):
```bash
git clone <your-repo-url> ~/ai-social-manager
cd ~/ai-social-manager
cp .env.cloud.example .env
node scripts/cloud-password.mjs --random
```
Copy the printed `ASM_PASSWORD_HASH='scrypt$...'` line into `.env` (keep the generated password somewhere safe — shown once), along with:
```dotenv
ASM_PUBLIC_ORIGIN=https://studio.yourdomain.com
ASM_TRUST_PROXY=1
ASM_CF_ACCESS_TEAM=yourteam
ASM_CF_ACCESS_AUD=<your-access-aud-tag>
CF_TUNNEL_TOKEN=<your-tunnel-token>
```

Prepare the persistent `./data` folder owned by the container's `node` user (`uid 1000` in `node:24-bookworm-slim`):
```bash
mkdir -p data
sudo chown -R 1000:1000 data
docker compose up -d --build
```

Verify health inside the VM:
```bash
docker compose ps
curl -fsS http://127.0.0.1:8787/api/health
```

Open `https://studio.yourdomain.com` in your browser, pass Cloudflare Access + your cloud dashboard password (`/login`), and open `#/settings`.

---

## Step 4: Migrate Keys, Voice, and OAuth

1. **Secrets (`Settings → AI` / `Settings → Accounts` / `Settings → System`):**
   Windows DPAPI-encrypted secrets from your laptop **cannot** be decrypted on Linux. On Linux, the app encrypts secrets using AES-256-GCM (`data/secrets/.keyfile`). Re-enter your free AI keys (`gemini_api_key`, `groq_api_key`, `openrouter_api_key`, etc.), `kaggle_api_token`, and OAuth client credentials once in Settings.
2. **Voice defaults (`Settings → Voice & video`):**
   Windows `sapi` does not exist on Linux containers. Keep default `kokoro` (cross-platform Node voice), `indicf5` (Kaggle), `piper`, or uploaded audio.
3. **OAuth Redirect URIs (now real HTTPS):**
   - **Google Cloud Console (YouTube):** add `https://studio.yourdomain.com/oauth/youtube/callback` to Authorized redirect URIs.
   - **Meta App Dashboard (Instagram):** add `https://studio.yourdomain.com/oauth/instagram/callback` to Valid OAuth Redirect URIs. Cloud HTTPS unlocks native one-click Instagram sign-in in the app (`redirectUri` starts with `https://`).
4. **Migrating database & media from Windows PC (optional):**
   Stop the Windows app (`scripts\stop.ps1`), create a backup snapshot in **System → Backups** (or `sqlite3` `VACUUM INTO`), copy `data/app.db` + `data/media/` to the VM's `~/ai-social-manager/data/`, verify ownership (`sudo chown -R 1000:1000 data`), and restart (`docker compose restart app`).

---

## Operational Security Checklist

- **Never map `0.0.0.0:8787` publicly in `docker-compose.yml`:** keep `127.0.0.1:8787:8787` so direct VM IP access cannot bypass Cloudflare Tunnel/Access.
- **Keep `/login` + Access both on:** even if a Cloudflare Access policy or tunnel hostname is misconfigured later, the app still locks behind `ASM_PASSWORD_HASH` (`scrypt`) + revocable signed sessions (`POST /logout`).
- **Automated off-VM backups:** configure **Settings → System → Backup copy folder** inside a mounted synced folder (`rclone` to Google Drive Free 15 GB / Backblaze free tier / periodic `scp` from your laptop) so a VM issue never loses your SQLite history.
