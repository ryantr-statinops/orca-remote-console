"""Bearer-protected control-plane actions router."""

from __future__ import annotations

import time
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status

from app.domain.models import ActionResult, AlertEvent
from app.entrypoints.deps import AppState, get_app_state, require_bearer_token

router = APIRouter(
    prefix="/api/actions",
    dependencies=[Depends(require_bearer_token)],
)

_REASON_STATUS_MAP: dict[str, int] = {
    "protected": status.HTTP_403_FORBIDDEN,
    "uid_mismatch": status.HTTP_403_FORBIDDEN,
    "not_found": status.HTTP_404_NOT_FOUND,
    "invalid_id": status.HTTP_400_BAD_REQUEST,
    "desktop_or_unsupervised": status.HTTP_409_CONFLICT,
    "timeout": status.HTTP_504_GATEWAY_TIMEOUT,
}


async def _audit_and_unwrap(state: AppState, rule_id: str, result: ActionResult) -> ActionResult:
    """Persist an action audit event in SQLite and raise HTTPException on failure."""
    await state.repo.save_alert_event(
        AlertEvent(
            ts=int(time.time()),
            rule_id=rule_id,
            severity="info" if result.ok else "warning",
            source="action",
            message=result.message,
        )
    )
    if not result.ok:
        reason = str(result.detail.get("reason") or "")
        code = _REASON_STATUS_MAP.get(reason, status.HTTP_500_INTERNAL_SERVER_ERROR)
        raise HTTPException(status_code=code, detail=result.message)
    return result


@router.post("/automations/{automation_id}/run", response_model=ActionResult)
async def run_automation(
    automation_id: str,
    state: Annotated[AppState, Depends(get_app_state)],
) -> ActionResult:
    """Trigger an Orca automation by UUID."""
    result = await state.action_executor.run_automation(automation_id)
    return await _audit_and_unwrap(state, f"action:automation_run:{automation_id}", result)


@router.post("/processes/{pid}/terminate", response_model=ActionResult)
async def terminate_process(
    pid: int,
    state: Annotated[AppState, Depends(get_app_state)],
) -> ActionResult:
    """Send SIGTERM to a user-owned process after UID and protected-PID checks."""
    result = await state.action_executor.terminate_process(pid)
    return await _audit_and_unwrap(state, f"action:process_terminate:{pid}", result)


@router.post("/orca/restart", response_model=ActionResult)
async def restart_orca(
    state: Annotated[AppState, Depends(get_app_state)],
) -> ActionResult:
    """Restart supervised `orca-serve.service` via `systemd --user`."""
    result = await state.action_executor.restart_orca()
    return await _audit_and_unwrap(state, "action:orca_restart", result)
