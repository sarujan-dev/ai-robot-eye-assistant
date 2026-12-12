# Deployment: running the assistant for real tablets

One laptop runs everything. Tablets on the same Wi-Fi open the app in their browser over HTTPS
(browsers allow the microphone only on HTTPS pages).

```
Tablet ──HTTPS──▶ laptop :4443  ── tablet app (static files), /api, /socket.io  (backend, Node)
                       │
                       └──▶ 127.0.0.1:8001  AI service (Whisper + Piper), never reachable from the network
                       └──▶ claude CLI      locked down, runs in an empty folder

Tablet ──HTTP───▶ laptop :4080  ── setup page + CA certificate download ONLY; everything else → HTTPS
```

## 1. First-time installation (once per laptop)

```bash
export PATH="$HOME/.local/bin:$PATH"
scripts/check-prereqs.sh
cp .env.example .env
(cd frontend && npm install)
(cd backend && npm install)
(cd ai-service && uv venv --python 3.12 .venv && uv pip install --python .venv -r requirements.txt)
ai-service/.venv/bin/python ai-service/scripts/download_models.py whisper small          # ~480 MB
ai-service/.venv/bin/python ai-service/scripts/download_models.py piper en_US-joe-medium
ai-service/.venv/bin/python ai-service/scripts/download_models.py piper ta_IN-google-medium
ai-service/.venv/bin/python ai-service/scripts/download_models.py piper si_LK-google-medium
claude    # log in to the Claude Code CLI once (subscription login), then exit
```

## 2. Start

```bash
./start.sh            # or ./start.sh --rebuild after updating the code
```

It checks prerequisites, creates certificates on first run, builds what is missing, applies database migrations,
starts the AI service and the HTTPS backend, waits until both are healthy, and prints the addresses.
Ctrl+C stops everything. Logs: `logs/ai-service.log`, `logs/backend.log`.

Ports: 4443 (HTTPS app), 4080 (setup page), 8001 (AI service, localhost only). Override with
`HTTPS_PORT`, `SETUP_PORT`, `AI_PORT`. If the laptop firewall (ufw) is enabled, allow 4443 and 4080 from the LAN.

## 3. Set up each tablet (once)

1. Connect the tablet to the same Wi-Fi as the laptop.
2. Open `http://<laptop-ip>:4080` and tap **Download the laptop's certificate**.
3. Install it as a **CA certificate**:
   - Android: Settings → Security → (More security settings →) Encryption & credentials → Install a certificate
     → **CA certificate** → choose `robot-eye-ca.crt`.
   - iPad: Settings → Profile Downloaded → Install; then Settings → General → About →
     Certificate Trust Settings → turn on *Robot Eye Assistant local CA*.
4. On the laptop: `./tablet.sh add tablet-1`. Open the printed `https://…/#pair=…` link on the tablet
   (send it by a private channel, or type the tablet ID and code into the pairing screen).
5. Allow the microphone when asked. Optional: browser menu → *Add to home screen* for a full-screen app.

### Why installing the CA is safe

`scripts/make-certs.sh` creates a private certificate authority that is **name-constrained**: it can only vouch
for private LAN addresses (10.x, 172.16–31.x, 192.168.x, 127.x), `localhost` and `*.local` names. Even if its key
were stolen, it could not be used to impersonate any public website to the tablets (verified: a certificate for
www.google.com signed by this CA is rejected). The key `certs/ca.key` stays on the laptop (mode 600, git-ignored).

To make each tablet look like a dedicated robot (installed fullscreen app, pinning, kiosk mode), continue with
**`docs/ANDROID_KIOSK.md`**.

## 4. Maintenance

| Situation | What to do |
|---|---|
| Laptop's IP address changed | Nothing: `start.sh` re-issues the server certificate automatically. Tablets keep the same CA; only the address in their bookmark changes. Give the laptop a fixed IP (router DHCP reservation) to avoid this. |
| Server certificate near expiry (397 days) | Automatic: `start.sh` renews it within 14 days of expiry. |
| Lost or stolen tablet | `./tablet.sh disable tablet-1` (its session ends immediately). Optionally remove the CA from that tablet. |
| Laptop replaced / CA key lost | Delete `certs/`, run `scripts/make-certs.sh`, reinstall `ca.crt` on every tablet. |
| Update the code | `./start.sh --rebuild` |

## 5. Run automatically at login (optional, not installed)

A systemd **user** service needs no root. Create `~/.config/systemd/user/robot-eye.service`:

```ini
[Unit]
Description=Robot Eye Assistant
After=network-online.target

[Service]
WorkingDirectory=%h/ai-robot-eye-assistant
ExecStart=%h/ai-robot-eye-assistant/start.sh
Restart=on-failure
RestartSec=10

[Install]
WantedBy=default.target
```

Then `systemctl --user daemon-reload && systemctl --user enable --now robot-eye`. The Claude CLI must already be
logged in for that user. Keep the laptop on mains power: on battery it is measurably slower (`docs/HARDWARE.md`).

## Development vs production

| | Development (`scripts/dev.sh`) | Production (`start.sh`) |
|---|---|---|
| Tablet app | Next.js dev server, http://localhost:3000 | static build served by the backend |
| Transport | HTTP (microphone works only on localhost) | HTTPS (TLS 1.2+), works across Wi-Fi |
| Simulator / dev panel | available (`?sim`) | not in the build |
