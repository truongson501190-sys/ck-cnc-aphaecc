import logging
from datetime import date, datetime, timezone
from typing import Any, Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field, ValidationError

from auth.dependencies import (
    AuthenticatedEmployee,
    get_current_user,
    require_delete_admin,
    require_role,
)
from config.settings import settings
from core.supabase_rest import service_role_headers

router = APIRouter(prefix="/api", tags=["system-data"])
logger = logging.getLogger(__name__)


class ProgressRecord(BaseModel):
    id: str = Field(min_length=1, max_length=200)
    order_number: str = Field(min_length=1, max_length=120)
    product_code: str = Field(min_length=1, max_length=120)
    product_name: str = Field(min_length=1, max_length=250)
    machine: str | None = Field(default=None, max_length=120)
    operator: str = Field(min_length=1, max_length=120)
    progress_percent: float = Field(ge=0, le=100)
    status: Literal["on_track", "delayed", "completed"]
    updated_at: date
    comment: str | None = Field(default=None, max_length=4000)
    raw_data: dict[str, Any] = Field(default_factory=dict)


class EmailConfig(BaseModel):
    smtpServer: str = Field(max_length=250)
    port: str = Field(max_length=10)
    fromAddress: str = Field(max_length=250)


class BackupConfig(BaseModel):
    enabled: bool
    frequency: Literal["daily", "weekly", "monthly"]
    retentionDays: int = Field(ge=1, le=3650)


class SystemSettings(BaseModel):
    companyName: str = Field(min_length=1, max_length=120)
    logoUrl: str = Field(default="", max_length=1_500_000)
    currency: Literal["VND", "USD", "EUR"]
    theme: Literal["light", "dark"]
    language: Literal["vi", "en"]
    emailConfig: EmailConfig
    backupConfig: BackupConfig


class SystemSettingsPayload(BaseModel):
    settings: SystemSettings


def _role_names(user: AuthenticatedEmployee) -> set[str]:
    return {user["role"].casefold(), user["role_group"].casefold()}


def require_progress_editor(
    user: AuthenticatedEmployee = Depends(get_current_user),
) -> AuthenticatedEmployee:
    if user["msnv"] == "1118" or _role_names(user) & {"admin", "manager", "duyệt", "quản lý"}:
        return user
    raise HTTPException(status_code=403, detail="Insufficient permissions to edit production progress")


def require_system_admin(
    user: AuthenticatedEmployee = Depends(get_current_user),
) -> AuthenticatedEmployee:
    if user["msnv"] == "1118" or "admin" in _role_names(user):
        return user
    raise HTTPException(status_code=403, detail="Administrator role is required")


async def _supabase_request(
    method: str,
    table: str,
    *,
    params: dict[str, str] | None = None,
    payload: dict[str, Any] | None = None,
    prefer: str | None = None,
) -> Any:
    headers = service_role_headers()
    if prefer:
        headers["Prefer"] = prefer
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.request(
                method,
                f"{settings.supabase_url.rstrip('/')}/rest/v1/{table}",
                headers=headers,
                params=params,
                json=payload,
            )
            response.raise_for_status()
            return response.json() if response.content else None
    except httpx.HTTPStatusError as exc:
        logger.error("Supabase %s %s failed with HTTP %s", method, table, exc.response.status_code)
        raise HTTPException(status_code=502, detail="Supabase data service failed") from exc
    except (httpx.RequestError, ValueError) as exc:
        logger.error("Supabase %s %s request failed: %s", method, table, type(exc).__name__)
        raise HTTPException(status_code=502, detail="Supabase data service unavailable") from exc


@router.get("/progress-tracking", response_model=list[ProgressRecord])
async def list_progress_tracking(
    _user: AuthenticatedEmployee = Depends(get_current_user),
) -> list[ProgressRecord]:
    rows = await _supabase_request(
        "GET",
        "progress_tracking",
        params={"select": "*", "order": "updated_at.desc"},
    )
    if not isinstance(rows, list):
        raise HTTPException(status_code=502, detail="Invalid progress data response")
    try:
        return [ProgressRecord.model_validate(row) for row in rows]
    except ValidationError as exc:
        logger.error("Supabase returned invalid progress records")
        raise HTTPException(status_code=502, detail="Invalid progress data response") from exc


@router.put("/progress-tracking/{entry_id}", status_code=204, response_class=Response)
async def save_progress_tracking(
    entry_id: str,
    entry: ProgressRecord,
    _user: AuthenticatedEmployee = Depends(require_progress_editor),
) -> Response:
    if entry.id != entry_id:
        raise HTTPException(status_code=422, detail="Progress record ID does not match the URL")
    await _supabase_request(
        "POST",
        "progress_tracking",
        params={"on_conflict": "id"},
        payload=entry.model_dump(mode="json"),
        prefer="resolution=merge-duplicates,return=minimal",
    )
    return Response(status_code=204)


@router.delete("/progress-tracking/{entry_id}", status_code=204, response_class=Response)
async def delete_progress_tracking(
    entry_id: str,
    _user: AuthenticatedEmployee = Depends(require_delete_admin),
) -> Response:
    await _supabase_request(
        "DELETE",
        "progress_tracking",
        params={"id": f"eq.{entry_id}"},
        prefer="return=minimal",
    )
    return Response(status_code=204)


@router.get("/system-settings")
async def load_system_settings(
    _user: AuthenticatedEmployee = Depends(require_system_admin),
) -> dict[str, Any]:
    rows = await _supabase_request(
        "GET",
        "system_settings",
        params={"id": "eq.global", "select": "settings,updated_at"},
    )
    if not isinstance(rows, list):
        raise HTTPException(status_code=502, detail="Invalid system settings response")
    if not rows:
        return {"settings": None, "updated_at": None}
    return {"settings": rows[0].get("settings"), "updated_at": rows[0].get("updated_at")}


@router.put("/system-settings", status_code=204, response_class=Response)
async def save_system_settings(
    payload: SystemSettingsPayload,
    _user: AuthenticatedEmployee = Depends(require_system_admin),
) -> Response:
    await _supabase_request(
        "POST",
        "system_settings",
        params={"on_conflict": "id"},
        payload={
            "id": "global",
            "settings": payload.settings.model_dump(),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        },
        prefer="resolution=merge-duplicates,return=minimal",
    )
    return Response(status_code=204)
