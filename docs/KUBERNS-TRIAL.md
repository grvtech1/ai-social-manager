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

For 502, check pause status, startup logs, actual Node version, command and port
before retrying. For 403, check the exact domain and proxy headers. A 401 after
a restart needs a fresh login. Do not weaken the laptop's loopback guard or the
trial's origin check. Never expose the dashboard or proxy a laptop port to fix a 502.
