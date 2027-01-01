"""Unit tests for runtime configuration defaults, env overrides, and guardrails."""

import pytest
from pydantic import ValidationError

from app.config import DEFAULT_WATCHED_SERVICES, Settings, load_settings


def test_config_defaults() -> None:
    """Default settings bind to loopback 127.0.0.1:8420 with documented cadences."""
    settings = load_settings(env={})
    assert settings.host == "127.0.0.1"
    assert settings.port == 8420
    assert settings.console_token == ""
    assert settings.watched_services == DEFAULT_WATCHED_SERVICES
    assert settings.host_poll_interval_s == 5.0
    assert settings.gpu_poll_interval_s == 30.0
    assert settings.service_poll_interval_s == 30.0
    assert settings.orca_poll_interval_s == 20.0
    assert settings.orca_command_timeout_s == 5.0
    assert settings.alert_cooldown_s == 300
    assert settings.db_path == "data/telemetry.db"


def test_config_env_overrides(monkeypatch: pytest.MonkeyPatch) -> None:
    """Environment variables override defaults cleanly."""
    monkeypatch.setenv("CONSOLE_PORT", "9000")
    monkeypatch.setenv("CONSOLE_TOKEN", "secret-token-123")
    monkeypatch.setenv("WATCHED_SERVICES", "tailscaled, docker , orca-serve ")
    monkeypatch.setenv("HOST_POLL_INTERVAL_S", "2.5")
    monkeypatch.setenv("ORCA_POLL_INTERVAL_S", "15")
    monkeypatch.setenv("ORCA_COMMAND_TIMEOUT_S", "4.5")
    monkeypatch.setenv("ALERT_COOLDOWN_S", "600")
    monkeypatch.setenv("TELEMETRY_DB_PATH", "/tmp/test.db")

    settings = load_settings()
    assert settings.port == 9000
    assert settings.console_token == "secret-token-123"
    assert settings.watched_services == ("tailscaled", "docker", "orca-serve")
    assert settings.host_poll_interval_s == 2.5
    assert settings.orca_poll_interval_s == 15.0
    assert settings.orca_command_timeout_s == 4.5
    assert settings.alert_cooldown_s == 600
    assert settings.db_path == "/tmp/test.db"


def test_config_rejects_non_loopback_host() -> None:
    """Exposing on 0.0.0.0 or a non-loopback address is forbidden."""
    with pytest.raises(ValidationError, match="Non-loopback bind host"):
        Settings(host="0.0.0.0")
