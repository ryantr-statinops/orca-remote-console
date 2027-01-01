# Operations Runbook

This runbook covers host preparation on Pop!_OS 24.04, running Orca and the console backend as supervised services, exposing HTTPS over Tailscale, and installing the PWA on iPhone.

---

## 1. Pop!_OS Lid-Close Power Policy

When operating the laptop as a headless or lid-closed agent host on AC power, prevent `systemd-logind` from suspending the machine when the lid closes:

1. Edit `/etc/systemd/logind.conf` (or create a drop-in `/etc/systemd/logind.conf.d/lid.conf`):
   ```ini
   [Login]
   HandleLidSwitchExternalPower=ignore
   ```
2. Apply the configuration:
   ```sh
   sudo systemctl restart systemd-logind
   ```
3. Verify the laptop remains reachable over Tailscale when plugged into AC power with the lid closed.
   > **Note:** Monitor `on_ac` and `battery_pct` alerts in the console—if AC power is disconnected, the collector emits a warning when `on_ac == false` or `battery_pct < 30%`.

---

## 2. Orca Runtime & Backend Supervision

### Orca Runtime (`orca serve --supervise`)
Run Orca's background runtime with supervision so agent sessions and CLI telemetry remain available:
```sh
orca serve --supervise
```
Verify reachability with:
```sh
orca status --json
```

### Console Backend (`systemd --user`)
Once `backend/` and `deploy/orca-remote-console.service` are implemented:

1. Generate a random `CONSOLE_TOKEN` and configure environment variables in `~/.config/orca-remote-console/env` (or the unit's `EnvironmentFile`).
2. Enable linger so user services survive logout if needed:
   ```sh
   loginctl enable-linger "$USER"
   ```
3. Install, enable, and start the user service:
   ```sh
   systemctl --user daemon-reload
   systemctl --user enable --now orca-remote-console.service
   systemctl --user status orca-remote-console.service
   ```
4. Confirm the backend is listening **only** on loopback:
   ```sh
   ss -tlnp | grep 8420
   # Expected: 127.0.0.1:8420 (never 0.0.0.0:8420)
   ```

---

## 3. Tailscale HTTPS (`tailscale serve`)

Expose the local single-origin FastAPI server over your private Tailnet with automatic TLS certificates:

```sh
tailscale serve --bg http://127.0.0.1:8420
```

Verify the active serve configuration and note your `.ts.net` URL:
```sh
tailscale serve status
# Example output: https://<laptop>.<tailnet>.ts.net (proxy http://127.0.0.1:8420)
```

To tear down exposure at any time:
```sh
tailscale serve off
```

---

## 4. iPhone Setup (Add to Home Screen)

1. Ensure the **Tailscale** app is installed and connected on your iPhone (same Tailnet as the laptop).
2. Open **Safari** on iPhone and navigate to `https://<laptop>.<tailnet>.ts.net`.
3. Complete the initial token setup by entering or scanning your `CONSOLE_TOKEN` (stored in `localStorage` for `POST /api/actions/*` authorization).
4. Tap the Safari **Share** button and select **Add to Home Screen**.
5. Launch `orca-remote-console` from the Home Screen icon.
6. **Verify Resume Behavior:** Lock the iPhone screen for ~5 minutes, unlock, and open the PWA—`visibilitychange` triggers `GET /api/snapshot` to resynchronize state within `< 1s`.
