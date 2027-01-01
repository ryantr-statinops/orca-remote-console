"""Runtime configuration and defaults for orca-remote-console backend."""

import os
from collections.abc import Mapping
from functools import lru_cache

from pydantic import BaseModel, Field, field_validator

LOOPBACK_HOSTS = frozenset({"127.0.0.1", "::1", "localhost"})
DEFAULT_WATCHED_SERVICES: tuple[str, ...] = ("tailscaled", "docker", "postgresql")


def _parse_services(raw: str | None) -> tuple[str, ...]:
    if raw is None:
        return DEFAULT_WATCHED_SERVICES
    parts = tuple(item.strip() for item in raw.split(",") if item.strip())
    return parts


class Settings(BaseModel):
    """Validated runtime settings with loopback-only bind enforcement."""

    host: str = "127.0.0.1"
    port: int = Field(default=8420, ge=1, le=65535)
    console_token: str = ""
    watched_services: tuple[str, ...] = DEFAULT_WATCHED_SERVICES
    host_poll_interval_s: float = Field(default=5.0, gt=0.0)
    gpu_poll_interval_s: float = Field(default=30.0, gt=0.0)
    service_poll_interval_s: float = Field(default=30.0, gt=0.0)
    orca_poll_interval_s: float = Field(default=20.0, gt=0.0)
    orca_command_timeout_s: float = Field(default=5.0, gt=0.0)
    alert_cooldown_s: int = Field(default=300, ge=0)
    db_path: str = "data/telemetry.db"

    @field_validator("host")
    @classmethod
    def _validate_loopback_host(cls, value: str) -> str:
        normalized = value.strip()
        if normalized not in LOOPBACK_HOSTS:
            raise ValueError(
                f"Non-loopback bind host {normalized!r} is forbidden; "
                f"must be one of {sorted(LOOPBACK_HOSTS)}"
            )
        return normalized


def load_settings(env: Mapping[str, str] | None = None) -> Settings:
    """Build Settings from environment variables (defaults to `os.environ`)."""
    source = os.environ if env is None else env
    return Settings(
        host=source.get("CONSOLE_HOST", "127.0.0.1"),
        port=int(source.get("CONSOLE_PORT", "8420")),
        console_token=source.get("CONSOLE_TOKEN", ""),
        watched_services=_parse_services(source.get("WATCHED_SERVICES")),
        host_poll_interval_s=float(source.get("HOST_POLL_INTERVAL_S", "5.0")),
        gpu_poll_interval_s=float(source.get("GPU_POLL_INTERVAL_S", "30.0")),
        service_poll_interval_s=float(source.get("SERVICE_POLL_INTERVAL_S", "30.0")),
        orca_poll_interval_s=float(source.get("ORCA_POLL_INTERVAL_S", "20.0")),
        orca_command_timeout_s=float(source.get("ORCA_COMMAND_TIMEOUT_S", "5.0")),
        alert_cooldown_s=int(source.get("ALERT_COOLDOWN_S", "300")),
        db_path=source.get("TELEMETRY_DB_PATH", "data/telemetry.db"),
    )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached process-wide Settings instance."""
    return load_settings()
