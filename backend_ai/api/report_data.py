import logging
from datetime import date, datetime, timezone
from typing import Any, Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from auth.dependencies import (
    AuthenticatedEmployee,
    get_current_user,
    require_delete_admin,
)
from config.settings import settings
from core.supabase_rest import service_role_headers

router = APIRouter(prefix="/api/reports", tags=["reports"])
logger = logging.getLogger(__name__)

ReportKind = Literal["maintenance", "qc"]
REPORT_CONFIG: dict[str, tuple[str, str]] = {
    "maintenance": ("maintenance_reports", "nhat_ky_bao_tri"),
    "qc": ("qc_reports", "nhat_ky_qc"),
}
PERMISSION_FIELDS = ("can_view", "can_add", "can_edit", "can_delete", "can_approve")


class MaintenanceReportInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=200, pattern=r"^[A-Za-z0-9._:-]+$")
    ngay: date | None = None
    machine_name: str | None = Field(default=None, max_length=250)
    equipment_code: str | None = Field(default=None, max_length=120)
    technician: str | None = Field(default=None, max_length=120)
    job_content: str | None = Field(default=None, max_length=4000)
    reason: str | None = Field(default=None, max_length=4000)
    corrective_action: str | None = Field(default=None, max_length=4000)
    replacement_parts: str | None = Field(default=None, max_length=4000)
    completion_time: str | None = Field(default=None, max_length=120)
    post_maintenance_status: str | None = Field(default=None, max_length=80)
    next_maintenance_schedule: date | None = None
    notes_attachments: str | None = Field(default=None, max_length=4000)
    status: str | None = Field(default=None, max_length=80)


class QcReportInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=200, pattern=r"^[A-Za-z0-9._:-]+$")
    ngay: date | None = None
    du_an: str | None = Field(default=None, max_length=250)
    ban_ve_so: str | None = Field(default=None, max_length=250)
    chi_tiet_so: str | None = Field(default=None, max_length=250)
    ten_chi_tiet: str | None = Field(default=None, max_length=250)
    inspected_quantity: int | None = Field(default=None, ge=0)
    result: Literal["OK", "NG"] | None = None
    inspector: str | None = Field(default=None, max_length=200)
    notes: str | None = Field(default=None, max_length=4000)
    status: str | None = Field(default=None, max_length=80)


REPORT_MODELS: dict[str, type[BaseModel]] = {
    "maintenance": MaintenanceReportInput,
    "qc": QcReportInput,
}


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


def _is_admin(user: AuthenticatedEmployee) -> bool:
    roles = {user["role"].casefold(), user["role_group"].casefold()}
    return user["msnv"] == "1118" or "admin" in roles


async def _get_permissions(user: AuthenticatedEmployee, module: str) -> dict[str, bool]:
    if _is_admin(user):
        return {field: True for field in PERMISSION_FIELDS}

    rows = await _supabase_request(
        "GET",
        "user_permissions",
        params={
            "select": ",".join(PERMISSION_FIELDS),
            "msnv": f"eq.{user['msnv']}",
            "module_key": f"eq.{module}",
        },
    )
    if not isinstance(rows, list):
        raise HTTPException(status_code=502, detail="Invalid permission data response")
    if not rows:
        return {field: False for field in PERMISSION_FIELDS}
    return {field: bool(rows[0].get(field)) for field in PERMISSION_FIELDS}


def _require_permission(permissions: dict[str, bool], action: str) -> None:
    allowed = permissions.get(action, False)
    if action == "can_view":
        allowed = any(permissions.values())
    if not allowed:
        raise HTTPException(status_code=403, detail="Insufficient report permissions")


@router.get("/{kind}")
async def list_reports(
    kind: ReportKind,
    user: AuthenticatedEmployee = Depends(get_current_user),
) -> list[dict[str, Any]]:
    table, module = REPORT_CONFIG[kind]
    _require_permission(await _get_permissions(user, module), "can_view")
    rows = await _supabase_request(
        "GET",
        table,
        params={"select": "*", "order": "ngay.desc"},
    )
    if not isinstance(rows, list):
        raise HTTPException(status_code=502, detail="Invalid report data response")
    return rows


@router.post("/{kind}", status_code=204, response_class=Response)
async def upsert_reports(
    kind: ReportKind,
    records: list[dict[str, Any]],
    user: AuthenticatedEmployee = Depends(get_current_user),
) -> Response:
    if not records or len(records) > 250:
        raise HTTPException(status_code=422, detail="Provide between 1 and 250 report records")

    table, module = REPORT_CONFIG[kind]
    permissions = await _get_permissions(user, module)
    model = REPORT_MODELS[kind]
    for raw_record in records:
        try:
            record = model.model_validate(raw_record)
        except ValidationError as exc:
            raise HTTPException(status_code=422, detail="Invalid report record") from exc

        report_id = str(record.id)
        existing_rows = await _supabase_request(
            "GET",
            table,
            params={
                "select": "id,created_at,created_by",
                "id": f"eq.{report_id}",
                "limit": "1",
            },
        )
        if not isinstance(existing_rows, list):
            raise HTTPException(status_code=502, detail="Invalid report lookup response")
        existing = existing_rows[0] if existing_rows else None
        _require_permission(permissions, "can_edit" if existing else "can_add")

        payload = record.model_dump(mode="json", exclude_unset=True)
        payload["created_at"] = (
            existing.get("created_at")
            if existing
            else datetime.now(timezone.utc).isoformat()
        )
        payload["created_by"] = existing.get("created_by") if existing else user["msnv"]
        payload["updated_at"] = datetime.now(timezone.utc).isoformat()

        await _supabase_request(
            "POST",
            table,
            params={"on_conflict": "id"},
            payload=payload,
            prefer="resolution=merge-duplicates,return=minimal",
        )
    return Response(status_code=204)


@router.delete("/{kind}/{report_id}", status_code=204, response_class=Response)
async def delete_report(
    kind: ReportKind,
    report_id: str,
    user: AuthenticatedEmployee = Depends(require_delete_admin),
) -> Response:
    if not report_id or len(report_id) > 200 or not all(
        char.isalnum() or char in "._:-" for char in report_id
    ):
        raise HTTPException(status_code=422, detail="Invalid report ID")
    table, module = REPORT_CONFIG[kind]
    _require_permission(await _get_permissions(user, module), "can_delete")
    await _supabase_request(
        "DELETE",
        table,
        params={"id": f"eq.{report_id}"},
        prefer="return=minimal",
    )
    return Response(status_code=204)
