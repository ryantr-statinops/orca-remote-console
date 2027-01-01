"""Measure steady-state FastAPI/uvicorn backend RSS on Linux against the 80 MB budget."""

from __future__ import annotations

import argparse
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

DEFAULT_BUDGET_MB = 80.0


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _read_rss_kb(pid: int) -> int:
    """Read resident set size (RSS) in KiB from `/proc/<pid>/status` or `ps`."""
    status_path = Path(f"/proc/{pid}/status")
    if status_path.is_file():
        for line in status_path.read_text(encoding="utf-8").splitlines():
            if line.startswith("VmRSS:"):
                parts = line.split()
                if len(parts) >= 2:
                    return int(parts[1])

    out = subprocess.check_output(
        ["ps", "-o", "rss=", "-p", str(pid)],
        text=True,
    ).strip()
    return int(out)


def _wait_for_health(base_url: str, timeout_s: float = 10.0) -> None:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(f"{base_url}/api/health", timeout=1.0) as resp:
                if resp.status == 200:
                    return
        except (urllib.error.URLError, TimeoutError):
            time.sleep(0.1)
    raise TimeoutError(f"Backend did not become healthy at {base_url} within {timeout_s}s")


def _warm_endpoints(base_url: str) -> None:
    for path in ("/api/snapshot", "/api/metrics/history?range=1h", "/metrics"):
        with urllib.request.urlopen(f"{base_url}{path}", timeout=2.0) as resp:
            resp.read()


def measure_steady_state_rss(
    *,
    duration_s: float = 10.0,
    interval_s: float = 1.0,
    budget_mb: float = DEFAULT_BUDGET_MB,
) -> tuple[list[float], bool]:
    """Start uvicorn on loopback, warm endpoints, and sample RSS over `duration_s`."""
    port = _find_free_port()
    base_url = f"http://127.0.0.1:{port}"
    backend_dir = Path(__file__).resolve().parents[1]

    with tempfile.TemporaryDirectory(prefix="orca-console-rss-") as tmp_dir:
        env = os.environ.copy()
        env["CONSOLE_HOST"] = "127.0.0.1"
        env["CONSOLE_PORT"] = str(port)
        env["TELEMETRY_DB_PATH"] = str(Path(tmp_dir) / "telemetry.db")
        env["PYTHONPATH"] = str(backend_dir)

        proc = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "uvicorn",
                "app.entrypoints.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
                "--log-level",
                "warning",
            ],
            cwd=str(backend_dir),
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
        )
        try:
            _wait_for_health(base_url)
            _warm_endpoints(base_url)

            samples_mb: list[float] = []
            end_time = time.monotonic() + duration_s
            while True:
                if proc.poll() is not None:
                    stderr = proc.stderr.read() if proc.stderr else ""
                    raise RuntimeError(f"uvicorn exited early ({proc.returncode}): {stderr}")
                rss_kb = _read_rss_kb(proc.pid)
                samples_mb.append(round(rss_kb / 1024.0, 2))
                if time.monotonic() >= end_time:
                    break
                time.sleep(interval_s)

            within_budget = max(samples_mb) < budget_mb
            return samples_mb, within_budget
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5.0)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=2.0)


def main() -> int:
    parser = argparse.ArgumentParser(description="Measure steady-state backend RSS.")
    parser.add_argument("--duration", type=float, default=10.0, help="Sampling duration in seconds")
    parser.add_argument("--interval", type=float, default=1.0, help="Sampling interval in seconds")
    parser.add_argument(
        "--budget-mb",
        type=float,
        default=DEFAULT_BUDGET_MB,
        help="RSS limit (MiB)",
    )
    args = parser.parse_args()

    samples_mb, ok = measure_steady_state_rss(
        duration_s=args.duration,
        interval_s=args.interval,
        budget_mb=args.budget_mb,
    )
    min_mb = min(samples_mb)
    avg_mb = round(sum(samples_mb) / len(samples_mb), 2)
    max_mb = max(samples_mb)
    final_mb = samples_mb[-1]

    print(
        f"RSS samples ({len(samples_mb)}): min={min_mb:.2f} MiB, "
        f"avg={avg_mb:.2f} MiB, max={max_mb:.2f} MiB, final={final_mb:.2f} MiB "
        f"(budget < {args.budget_mb:.2f} MiB)"
    )
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
