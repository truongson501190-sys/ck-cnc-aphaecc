import logging
from datetime import datetime, timezone
from typing import Any, Literal
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from api.stock_data import (
    StockMovement,
    authorize_stock_movement,
    post_authorized_stock_movement,
)
from api.stock_documents import get_stock_permissions
from auth.dependencies import AuthenticatedEmployee, get_current_user
from config.settings import settings
from core.supabase_rest import service_role_headers

router = APIRouter(prefix="/api/inventory-count", tags=["inventory-count"])
logger = logging.getLogger(__name__)

PERMISSION_FIELDS = ("can_view", "can_add", "can_edit", "can_delete", "can_approve")
SESSION_FIELDS = (
    "id,warehouse_id,status,counted_at,posted_at,created_by,notes,created_at"
)


class InventoryCountLineInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    productId: str = Field(min_length=1, max_length=200)
    countedQty: float = Field(ge=0)


class CreateInventoryCountInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    warehouseId: str = Field(min_length=1, max_length=200)
    notes: str | None = Field(default=None, max_length=4000)
    lines: list[InventoryCountLineInput] = Field(min_length=1, max_length=500)


async def _supabase_request(
    method: str,
    table: str,
    *,
    params: dict[str, str] | None = None,
    payload: Any = None,
    prefer: str | None = None,
) -> Any:
    headers = service_role_headers()
    if prefer:
        headers["Prefer"] = prefer
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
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
        logger.error(
            "Supabase inventory count request %s %s failed with HTTP %s",
            method,
            table,
            exc.response.status_code,
        )
        if exc.response.status_code == 409:
            raise HTTPException(status_code=409, detail="Inventory count conflicts with its current state") from exc
        if exc.response.status_code == 400:
            raise HTTPException(status_code=502, detail="Inventory count service rejected the request") from exc
        if exc.response.status_code == 404:
            raise HTTPException(status_code=404, detail="Inventory count not found") from exc
        raise HTTPException(status_code=502, detail="Inventory count service failed") from exc
    except (httpx.RequestError, ValueError) as exc:
        logger.error(
            "Supabase inventory count request %s %s failed: %s",
            method,
            table,
            type(exc).__name__,
        )
        raise HTTPException(status_code=502, detail="Inventory count service unavailable") from exc


def _require_permission(permissions: dict[str, bool], action: str) -> None:
    allowed = any(permissions.values()) if action == "can_view" else permissions.get(action, False)
    if not allowed:
        raise HTTPException(status_code=403, detail="Insufficient inventory count permissions")


async def _require_count_permission(user: AuthenticatedEmployee, action: str) -> None:
    _require_permission(await get_stock_permissions(user, "kiem_ke_kho"), action)


async def _get_system_quantities(
    warehouse_id: str,
    product_ids: list[str],
) -> dict[str, float]:
    quoted_ids = ",".join(
        '"' + product_id.replace("\\", "\\\\").replace('"', '\\"') + '"'
        for product_id in product_ids
    )
    rows = await _supabase_request(
        "GET",
        "v_stock_on_hand",
        params={
            "select": "product_id,quantity_on_hand",
            "warehouse_id": f"eq.{warehouse_id}",
            "product_id": f"in.({quoted_ids})",
        },
    )
    if not isinstance(rows, list):
        raise HTTPException(status_code=502, detail="Invalid stock balance response")
    return {
        str(row["product_id"]): float(row["quantity_on_hand"])
        for row in rows
        if row.get("product_id") is not None and row.get("quantity_on_hand") is not None
    }


@router.get("/sessions")
async def list_sessions(
    limit: int = Query(default=100, ge=1, le=500),
    warehouse_id: str | None = Query(default=None, alias="warehouseId", max_length=200),
    status: Literal["planned", "in_progress", "posted", "cancelled"] | None = None,
    user: AuthenticatedEmployee = Depends(get_current_user),
) -> list[dict[str, Any]]:
    await _require_count_permission(user, "can_view")
    params = {
        "select": SESSION_FIELDS,
        "order": "created_at.desc",
        "limit": str(limit),
    }
    if warehouse_id:
        params["warehouse_id"] = f"eq.{warehouse_id}"
    if status:
        params["status"] = f"eq.{status}"
    rows = await _supabase_request("GET", "inventory_count_sessions", params=params)
    if not isinstance(rows, list):
        raise HTTPException(status_code=502, detail="Invalid inventory count response")
    return rows


@router.post("/sessions", status_code=201)
async def create_session(
    data: CreateInventoryCountInput,
    user: AuthenticatedEmployee = Depends(get_current_user),
) -> dict[str, str]:
    await _require_count_permission(user, "can_add")
    product_ids = [line.productId for line in data.lines]
    if len(set(product_ids)) != len(product_ids):
        raise HTTPException(status_code=422, detail="Duplicate products are not allowed")
    system_quantities = await _get_system_quantities(data.warehouseId, product_ids)

    sessions = await _supabase_request(
        "POST",
        "inventory_count_sessions",
        params={"select": "id"},
        payload={
            "warehouse_id": data.warehouseId,
            "status": "planned",
            "notes": data.notes,
            "created_by": user["msnv"],
        },
        prefer="return=representation",
    )
    if not isinstance(sessions, list) or not sessions or not isinstance(sessions[0].get("id"), str):
        raise HTTPException(status_code=502, detail="Invalid inventory count session response")
    session_id = sessions[0]["id"]

    line_rows = [
        {
            "session_id": session_id,
            "product_id": line.productId,
            "counted_qty": line.countedQty,
            "system_qty": system_quantities.get(line.productId, 0),
        }
        for line in data.lines
    ]
    try:
        await _supabase_request(
            "POST",
            "inventory_count_lines",
            payload=line_rows,
            prefer="return=minimal",
        )
    except HTTPException:
        try:
            await _supabase_request(
                "DELETE",
                "inventory_count_sessions",
                params={"id": f"eq.{session_id}"},
                prefer="return=minimal",
            )
        except HTTPException as cleanup_error:
            logger.error("Failed to clean up incomplete inventory count session %s", session_id)
            raise HTTPException(
                status_code=502,
                detail="Inventory count line insert failed and session cleanup failed",
            ) from cleanup_error
        raise

    return {"sessionId": session_id}


@router.get("/sessions/{session_id}")
async def get_session(
    session_id: UUID,
    user: AuthenticatedEmployee = Depends(get_current_user),
) -> dict[str, Any]:
    await _require_count_permission(user, "can_view")
    session_key = str(session_id)
    sessions = await _supabase_request(
        "GET",
        "inventory_count_sessions",
        params={"select": SESSION_FIELDS, "id": f"eq.{session_key}", "limit": "1"},
    )
    if not isinstance(sessions, list) or not sessions:
        raise HTTPException(status_code=404, detail="Inventory count not found")
    lines = await _supabase_request(
        "GET",
        "inventory_count_lines",
        params={
            "select": "id,session_id,product_id,counted_qty,system_qty,variance_qty",
            "session_id": f"eq.{session_key}",
        },
    )
    if not isinstance(lines, list):
        raise HTTPException(status_code=502, detail="Invalid inventory count lines response")
    return {"session": sessions[0], "lines": lines}


@router.post("/sessions/{session_id}/apply")
async def apply_variance(
    session_id: UUID,
    user: AuthenticatedEmployee = Depends(get_current_user),
) -> dict[str, int]:
    await authorize_stock_movement(user, "ADJUSTMENT")
    session_key = str(session_id)
    sessions = await _supabase_request(
        "GET",
        "inventory_count_sessions",
        params={"select": "id,warehouse_id,status", "id": f"eq.{session_key}", "limit": "1"},
    )
    if not isinstance(sessions, list) or not sessions:
        raise HTTPException(status_code=404, detail="Inventory count not found")
    session = sessions[0]
    if session.get("status") in ("posted", "cancelled"):
        raise HTTPException(status_code=409, detail="Inventory count cannot be applied in its current state")

    lines = await _supabase_request(
        "GET",
        "inventory_count_lines",
        params={
            "select": "id,product_id,variance_qty",
            "session_id": f"eq.{session_key}",
        },
    )
    if not isinstance(lines, list):
        raise HTTPException(status_code=502, detail="Invalid inventory count lines response")

    adjusted_lines = 0
    for line in lines:
        variance = line.get("variance_qty")
        if variance is None or float(variance) == 0:
            continue
        movement = StockMovement(
            kind="ADJUSTMENT",
            productId=line["product_id"],
            quantity=float(variance),
            warehouseId=session["warehouse_id"],
            reference=f"INV-{session_key[:8]}",
            legacyTransactionId=f"inv-{session_key}:{line['id']}",
            documentId=session_key,
            documentLineId=line["id"],
            notes=f"Kiểm kê — chênh lệch {variance}",
        )
        await post_authorized_stock_movement(movement, user)
        adjusted_lines += 1

    now = datetime.now(timezone.utc).isoformat()
    await _supabase_request(
        "PATCH",
        "inventory_count_sessions",
        params={"id": f"eq.{session_key}"},
        payload={"status": "posted", "counted_at": now, "posted_at": now},
        prefer="return=minimal",
    )
    return {"adjustedLines": adjusted_lines}
