# Operations Runbook

This runbook covers host preparation on Pop!_OS 24.04, running Orca and the console backend as supervised services, one-command setup with QR onboarding, exposing HTTPS over Tailscale, and verifying the PWA on iPhone.

> **Availability:** **Section 1** (Pop!_OS lid-switch policy) and **Section 2a** (`orca serve --supervise`) work immediately today. **Sections 2b–4** (`deploy/setup.sh`, `systemd --user` units, `tailscale serve`, and iPhone PWA) apply once Phase 1–3 implementation is complete.

---

## 1. Pop!_OS Lid-Close Power Policy *(Works Today)*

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
   > **Note:** Monitor `on_ac` and `battery_pct` alerts in the console—if AC power is disconnected, the collector emits a warning per [API Contract & Orca Telemetry Mapping](api-and-telemetry.md#3-host-telemetry-watched-services--alert-engine).

---

## 2. Orca Runtime & Backend Supervision

### 2a. Orca Runtime (`orca serve --supervise`) *(Works Today)*
Run Orca's background runtime with supervision so agent sessions and CLI telemetry remain available:
```sh
orca serve --supervise
```
> **Important:** `orca serve --supervise` exits with **code 3** if Orca Desktop is already running for the same profile. Close Orca Desktop first before starting the supervised CLI server.

Verify reachability with:
```sh
orca status --json
```

### 2b. One-Command Setup (`deploy/setup.sh`) & `systemd --user` *(After Phase 1–3)*
Once `backend/`, `frontend/`, and `deploy/` are implemented, run the one-command setup script:
```sh
./deploy/setup.sh
```
`deploy/setup.sh` automates:
1. Installing backend dependencies and building `frontend/dist/`.
2. Generating a random `CONSOLE_TOKEN` into `~/.config/orca-remote-console/env` (`chmod 600`), alongside optional `WATCHED_SERVICES` (e.g. `tailscaled,docker,postgresql`) and `INotifier` settings (disabled by default via `NoOpNotifier`).
3. Enabling user linger (`loginctl enable-linger "$USER"`), checking whether Orca Desktop is already running, installing `deploy/orca-serve.service` (`orca serve --supervise` on boot with `RestartPreventExitStatus=3` to prevent crash-loops when Orca Desktop is open) and `deploy/orca-remote-console.service` (`Restart=always`, `RestartSec=3`, `MemoryHigh=90M`, `MemoryMax=256M`), and starting both units.
4. Running `tailscale serve --bg http://127.0.0.1:8420` (reminding you to run `sudo tailscale set --operator=$USER` if Tailscale operator permissions are not yet set).
5. Printing a terminal QR code for `https://<laptop>.<tailnet>.ts.net/#token=<CONSOLE_TOKEN>`.

Manual unit verification:
```sh
systemctl --user status orca-serve.service orca-remote-console.service
ss -tlnp | grep 8420
# Expected: 127.0.0.1:8420 (never 0.0.0.0:8420)
```

---

## 3. Tailscale HTTPS (`tailscale serve`) *(After Phase 1–3)*

`deploy/setup.sh` configures `tailscale serve` automatically. To inspect or manage it manually:

```sh
tailscale serve status
# Example output: https://<laptop>.<tailnet>.ts.net (proxy http://127.0.0.1:8420)
```

To tear down exposure at any time:
```sh
tailscale serve off
```

---

## 4. iPhone Setup & QA Checklist *(After Phase 1–3)*

### QR Onboarding & Add to Home Screen
1. Ensure the **Tailscale** app is installed and connected on your iPhone (same Tailnet as the laptop).
2. Scan the terminal QR code printed by `deploy/setup.sh` (or open `https://<laptop>.<tailnet>.ts.net/#token=<CONSOLE_TOKEN>` in **Safari**).
3. When opened inside the installed Home Screen PWA (`display-mode: standalone`), the client saves `CONSOLE_TOKEN` to `localStorage` and calls `history.replaceState` to strip `#token=` from the URL (or you can paste/update the token anytime in Tab 3 **Token Settings**).
4. Tap the Safari **Share** button and select **Add to Home Screen**.
5. Launch `orca-remote-console` from the Home Screen icon.

### iPhone QA Checklist
- [ ] **Install & Safe Area:** Opens full-screen from Home Screen with bottom 3-tab bar (`Overview`, `Fleet`, `System`) clear of the Home Indicator.
- [ ] **Live Telemetry & Charts:** Displays CPU, RAM, Temp, Battery/AC, Orca Runtime, Worktrees, and synchronized ECharts history (`1h / 6h / 24h / 7d / 30d`).
- [ ] **Lock/Unlock Resync:** Lock the iPhone screen for 5 minutes, unlock, and reopen the PWA—`visibilitychange` triggers `GET /api/snapshot` and resynchronizes state from the `In-Memory Snapshot Cache` in `< 1s`.
- [ ] **Protected Controls & Token:** Control-plane actions (`End process`, `Restart Orca`, `Run automation`) prompt with Bottom Action Sheets, return clear status/error messages (e.g., when Orca is running via Desktop vs `systemd --user`), and `CONSOLE_TOKEN` persists inside the Home Screen PWA.
- [ ] **Resource Budget:** Steady-state backend RSS remains under `80 MB` (`MemoryHigh=90M`, `MemoryMax=256M`).
