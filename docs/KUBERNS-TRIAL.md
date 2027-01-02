# AI PopUp on Kuberns · sample trial

The Windows app keeps its existing launcher, dashboard, private files and jobs.
Use the trial to check hosting, sign-in, the phone layout and editing choices on
three bundled scripts. All signed-in browsers share those samples. Each start
gets a fresh in-memory SQLite database. There is no sync or recovery after a stop.

## Why a separate entry

The old deployment at `ea35494f` reads `ASM_HOST` and `ASM_PORT` in
`src/config.js` lines 37–42. The server checks loopback at line 83 and listens
at line 350. A running process can be unreachable from the platform proxy.
The DPAPI message at `src/core/secrets.js` line 102 is a warning. Only the full
platform logs can establish the original failure.

The earlier `feat/cloud-deploy` at `e8ee7062` targets a persistent VM with a tunnel.
It still uses the laptop port at `src/config.js` lines 37–38. It selects phone,
cloud or laptop access by request in `src/web/http.js` lines 335–365 and permits
missing forwarded protocol and missing Origin in those cloud checks. It starts
the worker and scheduler at `src/server.js` lines 426–427 unless explicitly disabled.
Those are poor defaults for a temporary public service.

The new start command selects the mode before importing either server.
`PORT` by itself does not change local mode. A misspelled mode or incomplete trial
configuration stops startup. The trial never registers laptop routes, opens the
secret store, starts a worker or connects a platform account. It uses the app's
hook choice, rule-based look planner, revision checks and UI3 components.
The only changes supported are choosing a listed opening, planning looks and
setting a line's look. There is no upload, generation, render, review or publishing.

## Before any deployment

1. Keep automatic deployments off. Use the reviewed commit only after approval
   and the project's full release checks. Verify remaining trial time, credits and
   deployment quota. Leave the service paused if it would incur a charge.
2. Use a single **web** service, one instance, Node **24.x** as required by
   `package.json`, and the repository root. Use `npm ci --ignore-scripts --no-audit --no-fund`
   for installation. No build step, volume, worker, extra port or Docker is needed.
   Start with **`npm start`**. A direct `node src/server.js` starts the laptop dashboard.
3. Obtain the HTTPS hostname assigned to this service. A new branch may have
   a different URL. Require HTTPS at the edge, preserve Host, overwrite
   `X-Forwarded-Proto` with `https` and strip client forwarding headers. If the proxy
   sends `X-Forwarded-Host`, it must match. The backend port must be private to
   the trusted proxy. Confirm these properties before using the sign-in code.
4. In a private interactive terminal run `node scripts/cloud-trial-key.mjs`.
   Save the random sign-in code in a password manager. Do not use a human password,
   a third-party API key or the laptop launch key. Keep the code out of logs, URLs,
   build settings, screenshots and chat. The platform needs only the verifier.

| Runtime setting | Value |
| --- | --- |
| `ASM_CLOUD_MODE` | `trial` |
| `ASM_PUBLIC_ORIGIN` | Exact lower-case HTTPS origin such as `https://studio.example.com` without a trailing slash, path or port |
| `ASM_TRIAL_KEY_SHA256` | The 64 lower-case hex digits from the generator, in a secret setting |
| `PORT` | Let Kuberns assign this. The web listener uses `0.0.0.0` on this port. |

Do not copy laptop environment variables, backups, keys, databases, recordings
or media folders. Do not configure a payment method for this check. The old
`ASM_PASSWORD_HASH`, `ASM_TRUST_PROXY` and tunnel settings do not enable this mode.
The [Kuberns Node.js guide](https://docs.kuberns.com/docs/tutorials/nodejs)
describes automatic port assignment and runtime selection.

## Verify after approval

1. Check the selected branch and commit in the dashboard. Expect one startup
   line beginning `AI PopUp trial listening on 0.0.0.0:` with the assigned port.
   Use `GET /api/health` for readiness. Expect 200 and
   `{"ok":true,"data":{"status":"ok"},"error":null}`. An anonymous internal
   probe at `/` without proxy or browser headers receives the same minimal answer.
2. The public HTTPS root should show **Try the script planner**. A readiness
   response alone does not verify routing. Before sign-in, `/api/content` must
   give 401. Never proceed through an unexpected origin, insecure page or proxy error.
3. Sign in. Select a sample, change its opening, plan looks and select Paper
   drawing for a line. Refresh and check both choices. A second tab with an
   older line revision should be asked to reload. Sign out and refresh.
4. A login lasts at most two hours. The ninth login attempt in a minute is
   limited across the whole trial. Up to eight sessions share one code. To revoke
   every session, replace the verifier with a fresh one and restart the trial.
5. Stop the trial when finished. To roll back, keep it stopped and remove its
   trial settings. Keep the laptop app running as usual.

## Connect a Windows preview worker

Set `ASM_WORKER_SHA256` on Kuberns to the SHA-256 verifier of a second random
256-bit code. Use a different code from browser sign-in. Generate the pair
with `node scripts/cloud-trial-key.mjs` in a private terminal and use only the
digest from its last line. Store the worker code in the owner's password manager
and load it into `ASM_PREVIEW_TOKEN` in the worker process only. Set
`ASM_PREVIEW_ORIGIN` to the exact public HTTPS origin and run
`node scripts/hybrid-preview.mjs` on the laptop using the same tested commit.
The worker exits after one job or two hours. It needs FFmpeg, FFprobe, Windows
speech synthesis and the app's usual minimum of 3 GB free on the output drive.

On the trial home screen open **Edit & preview**, choose the card style, captions
and sound effects, then press **Make preview on laptop** once the laptop is connected.
The worker saves a 540 × 960 MP4 in a new session folder under
`AI-PopUp-Previews` in the user's home folder. It uses the bundled English scripts
and a synthetic Windows voice. The file stays on the laptop. Visual planning,
including Paper drawing and 3D selections, is separate from this card preview.
Calendar, Carousel and Results initially show empty trial data.

The worker contacts one origin over HTTPS. One lease covers one exact draft
revision. Worker requests carry a separate credential and accept no browser
session. A lost or expired job is never reissued automatically. If the browser
reports a lost connection, check the laptop before requesting another preview.
Removing `ASM_WORKER_SHA256` and redeploying restores the script planner.

Running production on Kuberns requires persistent project storage, user access
controls, file permissions and a reviewed way to pair projects with laptop files.
Publishing needs its own account and approval flow. Trial data, including any
queued job, disappears when the process exits. Use the local app for real work.

For 502, check pause status, startup logs, actual Node version, command and port
before retrying. For 403, check the exact domain and proxy headers. A 401 after
a restart needs a fresh login. Do not weaken the laptop's loopback guard or the
trial's origin check. Never expose the dashboard or proxy a laptop port to fix a 502.
