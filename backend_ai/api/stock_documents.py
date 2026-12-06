import logging
from datetime import date
from typing import Any, Literal
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from auth.dependencies import (
    AuthenticatedEmployee,
    get_current_user,
    require_delete_admin,
)
from config.settings import settings
from core.supabase_rest import service_role_headers

router = APIRouter(prefix="/api/stock-documents", tags=["stock-documents"])
logger = logging.getLogger(__name__)

DocumentType = Literal["IN", "OUT", "TRANSFER", "OIL_OUT", "ADJUSTMENT", "INVENTORY"]
WorkflowStatus = Literal["draft", "pending", "approved", "transferred", "received", "rejected", "posted"]
PERMISSION_FIELDS = ("can_view", "can_add", "can_edit", "can_delete", "can_approve")
DOCUMENT_MODULES: dict[str, str] = {
    "IN": "nhap_kho",
    "OUT": "xuat_kho",
    "TRANSFER": "chuyen_kho",
    "OIL_OUT": "xuat_dau",
    "ADJUSTMENT": "kiem_ke_kho",
    "INVENTORY": "kiem_ke_kho",
}


class StockDocumentLineInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    lineNo: int = Field(ge=1)
    productId: str = Field(min_length=1, max_length=200)
    quantity: float = Field(gt=0)
    unit: str | None = Field(default=None, max_length=80)
    unitCost: float = Field(default=0, ge=0)
    totalValue: float | None = Field(default=None, ge=0)
    notes: str | None = Field(default=None, max_length=4000)
    machineId: UUID | None = None
    projectId: UUID | None = None


class StockDocumentCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str | None = Field(default=None, min_length=1, max_length=200, pattern=r"^[A-Za-z0-9._:-]+$")
    documentType: DocumentType
    referenceNumber: str = Field(min_length=1, max_length=200)
    transactionDate: date | None = None
    warehouseId: str | None = Field(default=None, max_length=200)
    fromWarehouseId: str | None = Field(default=None, max_length=200)
    toWarehouseId: str | None = Field(default=None, max_length=200)
    supplier: str | None = Field(default=None, max_length=250)
    projectId: str | None = Field(default=None, max_length=200)
    metadata: dict[str, Any] = Field(default_factory=dict)
    notes: str | None = Field(default=None, max_length=4000)
    createdBy: str | None = Field(default=None, max_length=200)
    lines: list[StockDocumentLineInput] = Field(min_length=1, max_length=500)


class StockDocumentUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    transactionDate: date | None = None
    warehouseId: str | None = Field(default=None, max_length=200)
    fromWarehouseId: str | None = Field(default=None, max_length=200)
    toWarehouseId: str | None = Field(default=None, max_length=200)
    supplier: str | None = Field(default=None, max_length=250)
    projectId: str | None = Field(default=None, max_length=200)
    metadata: dict[str, Any] | None = None
    notes: str | None = Field(default=None, max_length=4000)
    lines: list[StockDocumentLineInput] | None = Field(default=None, min_length=1, max_length=500)


class WorkflowUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["approved", "transferred", "received", "rejected", "posted"]
    reason: str | None = Field(default=None, max_length=4000)


async def _supabase_request(
    method: str,
    resource: str,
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
                f"{settings.supabase_url.rstrip('/')}/rest/v1/{resource}",
                headers=headers,
                params=params,
                json=payload,
            )
            response.raise_for_status()
            return response.json() if response.content else None
    except httpx.HTTPStatusError as exc:
        logger.error(
            "Supabase stock document request %s %s failed with HTTP %s",
            method,
            resource,
            exc.response.status_code,
        )
        if exc.response.status_code in (400, 409):
            raise HTTPException(status_code=409, detail="Stock document conflicts with its current state") from exc
        if exc.response.status_code == 404:
            raise HTTPException(status_code=404, detail="Stock document not found") from exc
        raise HTTPException(status_code=502, detail="Stock document service failed") from exc
    except (httpx.RequestError, ValueError) as exc:
        logger.error(
            "Supabase stock document request %s %s failed: %s",
            method,
            resource,
            type(exc).__name__,
        )
        raise HTTPException(status_code=502, detail="Stock document service unavailable") from exc


def _is_admin(user: AuthenticatedEmployee) -> bool:
    roles = {user["role"].casefold(), user["role_group"].casefold()}
    return user["msnv"] == "1118" or "admin" in roles


async def get_stock_permissions(user: AuthenticatedEmployee, module: str) -> dict[str, bool]:
    if _is_admin(user):
        return {field: True for field in PERMISSION_FIELDS}

    rows = await _supabase_request(
        "GET",
        "user_permissions",
        params={
            "select": ",".join(PERMISSION_FIELDS),
            "msnv": f"eq.{user['msnv']}",
            "module_key": f"eq.{module}",
            "limit": "1",
        },
    )
    if not isinstance(rows, list):
        raise HTTPException(status_code=502, detail="Invalid stock permission response")
    if not rows:
        return {field: False for field in PERMISSION_FIELDS}
    return {field: bool(rows[0].get(field)) for field in PERMISSION_FIELDS}


def _require_permission(permissions: dict[str, bool], action: str) -> None:
    if action == "can_view":
        allowed = any(permissions.values())
    else:
        allowed = permissions.get(action, False)
    if not allowed:
        raise HTTPException(status_code=403, detail="Insufficient stock document permissions")


async def _document_permissions(
    document_type: str,
    user: AuthenticatedEmployee,
    action: str,
) -> None:
    module = DOCUMENT_MODULES.get(document_type)
    if not module:
        raise HTTPException(status_code=422, detail="Unsupported stock document type")
    _require_permission(await get_stock_permissions(user, module), action)


def _line_payload(line: StockDocumentLineInput) -> dict[str, Any]:
    return {
        "line_no": line.lineNo,
        "product_id": line.productId,
        "quantity": line.quantity,
        "unit": line.unit,
        "unit_cost": line.unitCost,
        "total_value": line.totalValue if line.totalValue is not None else line.quantity * line.unitCost,
        "notes": line.notes,
        "machine_id": str(line.machineId) if line.machineId else None,
        "project_id": str(line.projectId) if line.projectId else None,
    }


def _document_payload(document: StockDocumentCreate, user: AuthenticatedEmployee) -> dict[str, Any]:
    return {
        "id": document.id,
        "document_type": document.documentType,
        "reference_number": document.referenceNumber,
        "transaction_date": document.transactionDate.isoformat() if document.transactionDate else None,
        "warehouse_id": document.warehouseId,
        "from_warehouse_id": document.fromWarehouseId,
        "to_warehouse_id": document.toWarehouseId,
        "supplier": document.supplier,
        "project_id": document.projectId,
        "metadata": document.metadata,
        "notes": document.notes,
        "created_by": user["msnv"],
    }


def _normalize_document(row: dict[str, Any]) -> dict[str, Any]:
    result = dict(row)
    lines = result.pop("stock_document_lines", [])
    result["lines"] = sorted(lines or [], key=lambda line: line.get("line_no", 0))
    return result


@router.get("")
async def list_stock_documents(
    document_type: DocumentType | None = Query(default=None, alias="documentType"),
    workflow_status: WorkflowStatus | None = Query(default=None, alias="workflowStatus"),
    warehouse_id: str | None = Query(default=None, alias="warehouseId", max_length=200),
    from_date: date | None = Query(default=None, alias="fromDate"),
    to_date: date | None = Query(default=None, alias="toDate"),
    limit: int = Query(default=100, ge=1, le=500),
    user: AuthenticatedEmployee = Depends(get_current_user),
) -> list[dict[str, Any]]:
    allowed_types: list[str] = []
    if document_type:
        await _document_permissions(document_type, user, "can_view")
        allowed_types = [document_type]
    else:
        report_permissions = await get_stock_permissions(user, "bao_cao_kho")
        if any(report_permissions.values()):
            allowed_types = list(DOCUMENT_MODULES)
        else:
            for kind, module in DOCUMENT_MODULES.items():
                permissions = await get_stock_permissions(user, module)
                if any(permissions.values()):
                    allowed_types.append(kind)
        if not allowed_types:
            raise HTTPException(status_code=403, detail="Insufficient stock document permissions")

    params = {
        "select": "*,stock_document_lines(*)",
        "document_type": f"eq.{document_type}" if document_type else f"in.({','.join(allowed_types)})",
        "order": "created_at.desc",
        "limit": str(limit),
    }
    if workflow_status:
        params["workflow_status"] = f"eq.{workflow_status}"
    if warehouse_id:
        params["warehouse_id"] = f"eq.{warehouse_id}"
    if from_date and to_date:
        params["and"] = (
            f"(transaction_date.gte.{from_date.isoformat()},"
            f"transaction_date.lte.{to_date.isoformat()})"
        )
    elif from_date:
        params["transaction_date"] = f"gte.{from_date.isoformat()}"
    elif to_date:
        params["transaction_date"] = f"lte.{to_date.isoformat()}"

    rows = await _supabase_request("GET", "stock_documents", params=params)
    if not isinstance(rows, list):
        raise HTTPException(status_code=502, detail="Invalid stock document response")
    return [_normalize_document(row) for row in rows]


@router.post("", status_code=201)
async def create_stock_document(
    document: StockDocumentCreate,
    user: AuthenticatedEmployee = Depends(get_current_user),
) -> dict[str, str]:
    await _document_permissions(document.documentType, user, "can_add")
    row = await _supabase_request(
        "POST",
        "rpc/create_stock_document",
        payload={
            "p_document": _document_payload(document, user),
            "p_lines": [_line_payload(line) for line in document.lines],
        },
    )
    if not isinstance(row, str) or not row:
        logger.error("Create stock document RPC returned an invalid result")
        raise HTTPException(status_code=502, detail="Invalid stock document response")
    return {"documentId": row}


@router.get("/{document_id}")
async def get_stock_document(
    document_id: str,
    user: AuthenticatedEmployee = Depends(get_current_user),
) -> dict[str, Any]:
    rows = await _supabase_request(
        "GET",
        "stock_documents",
        params={
            "select": "*,stock_document_lines(*)",
            "id": f"eq.{document_id}",
            "limit": "1",
        },
    )
    if not isinstance(rows, list):
        raise HTTPException(status_code=502, detail="Invalid stock document response")
    if not rows:
        raise HTTPException(status_code=404, detail="Stock document not found")
    row = _normalize_document(rows[0])
    await _document_permissions(row.get("document_type", ""), user, "can_view")
    return {"document": row, "lines": row["lines"]}


@router.put("/{document_id}", status_code=204, response_class=Response)
async def update_stock_document(
    document_id: str,
    update: StockDocumentUpdate,
    user: AuthenticatedEmployee = Depends(get_current_user),
) -> Response:
    existing = await _supabase_request(
        "GET",
        "stock_documents",
        params={"select": "document_type", "id": f"eq.{document_id}", "limit": "1"},
    )
    if not isinstance(existing, list):
        raise HTTPException(status_code=502, detail="Invalid stock document response")
    if not existing:
        raise HTTPException(status_code=404, detail="Stock document not found")
    await _document_permissions(existing[0].get("document_type", ""), user, "can_edit")

    fields = update.model_dump(exclude_unset=True, mode="json")
    lines = fields.pop("lines", None)
    payload = {
        {
            "transactionDate": "transaction_date",
            "warehouseId": "warehouse_id",
            "fromWarehouseId": "from_warehouse_id",
            "toWarehouseId": "to_warehouse_id",
            "supplier": "supplier",
            "projectId": "project_id",
            "metadata": "metadata",
            "notes": "notes",
        }[key]: value
        for key, value in fields.items()
    }
    if not payload and lines is None:
        raise HTTPException(status_code=422, detail="Provide at least one stock document field to update")
    await _supabase_request(
        "POST",
        "rpc/update_stock_document",
        payload={
            "p_document_id": document_id,
            "p_document": payload,
            "p_lines": [_line_payload(line) for line in update.lines] if update.lines is not None else None,
        },
    )
    return Response(status_code=204)


@router.post("/{document_id}/workflow", status_code=204, response_class=Response)
async def update_stock_document_workflow(
    document_id: str,
    update: WorkflowUpdate,
    user: AuthenticatedEmployee = Depends(get_current_user),
) -> Response:
    rows = await _supabase_request(
        "GET",
        "stock_documents",
        params={"select": "document_type", "id": f"eq.{document_id}", "limit": "1"},
    )
    if not isinstance(rows, list):
        raise HTTPException(status_code=502, detail="Invalid stock document response")
    if not rows:
        raise HTTPException(status_code=404, detail="Stock document not found")
    await _document_permissions(rows[0].get("document_type", ""), user, "can_approve")
    await _supabase_request(
        "POST",
        "rpc/update_stock_document_workflow",
        payload={
            "p_document_id": document_id,
            "p_status": update.status,
            "p_actor": user["msnv"],
            "p_reason": update.reason,
        },
    )
    return Response(status_code=204)


@router.delete("/{document_id}", status_code=204, response_class=Response)
async def delete_stock_document(
    document_id: str,
    user: AuthenticatedEmployee = Depends(require_delete_admin),
) -> Response:
    rows = await _supabase_request(
        "GET",
        "stock_documents",
        params={"select": "document_type", "id": f"eq.{document_id}", "limit": "1"},
    )
    if not isinstance(rows, list):
        raise HTTPException(status_code=502, detail="Invalid stock document response")
    if not rows:
        raise HTTPException(status_code=404, detail="Stock document not found")
    await _document_permissions(rows[0].get("document_type", ""), user, "can_delete")
    await _supabase_request(
        "POST",
        "rpc/delete_stock_document",
        payload={"p_document_id": document_id},
    )
    return Response(status_code=204)
