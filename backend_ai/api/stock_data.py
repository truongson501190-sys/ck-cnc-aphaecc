import logging
from datetime import datetime
from typing import Any, Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from auth.dependencies import AuthenticatedEmployee, get_current_user
from config.settings import settings
from core.supabase_rest import service_role_headers
from api.stock_documents import DOCUMENT_MODULES, get_stock_permissions

router = APIRouter(prefix="/api", tags=["stock-data"])
logger = logging.getLogger(__name__)


class StockMovement(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    kind: Literal["IN", "OUT", "OIL_OUT", "TRANSFER", "ADJUSTMENT"]
    productId: str = Field(min_length=1, max_length=200)
    quantity: float
    warehouseId: str | None = Field(default=None, max_length=200)
    fromWarehouseId: str | None = Field(default=None, max_length=200)
    toWarehouseId: str | None = Field(default=None, max_length=200)
    unitCost: float = Field(default=0, ge=0)
    reference: str | None = Field(default=None, max_length=200)
    legacyTransactionId: str | None = Field(default=None, max_length=200)
    documentId: str | None = Field(default=None, max_length=200)
    documentLineId: str | None = Field(default=None, max_length=200)
    notes: str | None = Field(default=None, max_length=4000)
    occurredAt: datetime | None = None


def _require_stock_poster(user: AuthenticatedEmployee) -> None:
    roles = {user["role"].casefold(), user["role_group"].casefold()}
    if user["msnv"] == "1118" or roles & {"admin", "manager", "duyệt", "quản lý"}:
        return
    raise HTTPException(status_code=403, detail="A manager or approver role is required to post stock movements")


async def _require_stock_module_approval(user: AuthenticatedEmployee, kind: str) -> None:
    module = DOCUMENT_MODULES.get(kind)
    if not module:
        raise HTTPException(status_code=422, detail="Unsupported stock movement kind")
    permissions = await get_stock_permissions(user, module)
    if not permissions.get("can_approve", False):
        raise HTTPException(status_code=403, detail="Stock module approval permission is required")


async def authorize_stock_movement(user: AuthenticatedEmployee, kind: str) -> None:
    _require_stock_poster(user)
    await _require_stock_module_approval(user, kind)


def _rpc_params(movement: StockMovement, user: AuthenticatedEmployee) -> dict[str, Any]:
    if movement.kind == "ADJUSTMENT":
        if movement.quantity == 0 or not movement.warehouseId:
            raise HTTPException(status_code=422, detail="Adjustment requires a non-zero quantity and warehouse")
    elif movement.quantity <= 0:
        raise HTTPException(status_code=422, detail="Stock movement quantity must be greater than zero")

    if movement.kind == "TRANSFER":
        if not movement.fromWarehouseId or not movement.toWarehouseId:
            raise HTTPException(status_code=422, detail="Transfer requires source and destination warehouses")
        if movement.fromWarehouseId == movement.toWarehouseId:
            raise HTTPException(status_code=422, detail="Transfer warehouses must be different")
    elif movement.kind != "ADJUSTMENT" and not movement.warehouseId:
        raise HTTPException(status_code=422, detail="Stock movement requires a warehouse")

    params = {
        "p_movement_kind": movement.kind,
        "p_product_id": movement.productId,
        "p_quantity": movement.quantity,
        "p_unit_cost": movement.unitCost,
        "p_created_by": user["msnv"],
    }
    optional_params = {
        "p_warehouse_id": movement.warehouseId,
        "p_from_warehouse_id": movement.fromWarehouseId,
        "p_to_warehouse_id": movement.toWarehouseId,
        "p_reference": movement.reference,
        "p_legacy_transaction_id": movement.legacyTransactionId,
        "p_notes": movement.notes,
        "p_occurred_at": movement.occurredAt.isoformat() if movement.occurredAt else None,
        "p_document_id": movement.documentId,
        "p_document_line_id": movement.documentLineId,
    }
    params.update({key: value for key, value in optional_params.items() if value is not None})
    return params


async def _post_movement_rpc(function_name: str, params: dict[str, Any]) -> Any:
    headers = service_role_headers()
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            response = await client.post(
                f"{settings.supabase_url.rstrip('/')}/rest/v1/rpc/{function_name}",
                headers=headers,
                json=params,
            )
            response.raise_for_status()
            return response.json()
    except httpx.HTTPStatusError as exc:
        if _is_stock_conflict_response(exc.response):
            logger.warning("Supabase stock RPC %s rejected a stock movement", function_name)
            raise HTTPException(
                status_code=409,
                detail="Insufficient stock or stock valuation conflict",
            ) from exc
        logger.error("Supabase stock RPC %s failed with HTTP %s", function_name, exc.response.status_code)
        raise HTTPException(status_code=502, detail="Stock movement service failed") from exc
    except (httpx.RequestError, ValueError) as exc:
        logger.error("Supabase stock RPC %s request failed: %s", function_name, type(exc).__name__)
        raise HTTPException(status_code=502, detail="Stock movement service unavailable") from exc


def _is_stock_conflict_response(response: httpx.Response) -> bool:
    if response.status_code == 409:
        return True
    if response.status_code != 400:
        return False
    try:
        error = response.json()
    except ValueError:
        return False
    if not isinstance(error, dict):
        return False
    message = error.get("message")
    return error.get("code") == "23514" or (
        isinstance(message, str)
        and message.startswith(
            ("insufficient stock:", "Cannot determine weighted-average cost:")
        )
    )


async def post_authorized_stock_movement(
    movement: StockMovement,
    user: AuthenticatedEmployee,
) -> dict[str, list[str]]:
    params = _rpc_params(movement, user)
    function_name = (
        "post_warehouse_movement"
        if movement.kind == "ADJUSTMENT"
        else "post_warehouse_movement_weighted_average"
    )
    result = await _post_movement_rpc(function_name, params)
    if not isinstance(result, dict) or not isinstance(result.get("ledger_entry_ids"), list):
        logger.error("Supabase stock RPC %s returned an invalid response", function_name)
        raise HTTPException(status_code=502, detail="Invalid stock movement response")
    ids = result["ledger_entry_ids"]
    if not ids or any(not isinstance(item, str) for item in ids):
        raise HTTPException(status_code=502, detail="Invalid stock movement response")
    return {"ledger_entry_ids": ids}


@router.post("/stock-movements")
async def post_stock_movement(
    movement: StockMovement,
    user: AuthenticatedEmployee = Depends(get_current_user),
) -> dict[str, list[str]]:
    await authorize_stock_movement(user, movement.kind)
    return await post_authorized_stock_movement(movement, user)
