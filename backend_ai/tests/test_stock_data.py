import asyncio

import httpx
import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from api import stock_data
from auth.dependencies import get_current_user


@pytest.fixture(autouse=True)
def allow_module_approvals(monkeypatch):
    async def allow(_user, _module):
        return {
            "can_view": True,
            "can_add": True,
            "can_edit": True,
            "can_delete": True,
            "can_approve": True,
        }

    monkeypatch.setattr(stock_data, "get_stock_permissions", allow)


def _client_for(user: dict[str, str]) -> TestClient:
    app = FastAPI()
    app.include_router(stock_data.router)
    app.dependency_overrides[get_current_user] = lambda: user
    return TestClient(app)


def _movement_payload() -> dict:
    return {
        "kind": "OUT",
        "productId": "PART-1",
        "quantity": 2,
        "warehouseId": "WH-1",
        "unitCost": 10,
        "legacyTransactionId": "TX-1:LINE-1",
        "documentId": "TX-1",
        "documentLineId": "LINE-1",
    }


def test_stock_post_requires_manager_or_approver(monkeypatch):
    called = False

    async def fake_rpc(*args, **kwargs):
        nonlocal called
        called = True

    monkeypatch.setattr(stock_data, "_post_movement_rpc", fake_rpc)
    client = _client_for({"msnv": "2000", "role": "user", "role_group": "User"})

    response = client.post("/api/stock-movements", json=_movement_payload())

    assert response.status_code == 403
    assert not called


def test_manager_stock_post_uses_weighted_average_rpc(monkeypatch):
    captured = {}

    async def fake_rpc(function_name, params):
        captured["function_name"] = function_name
        captured["params"] = params
        return {"ledger_entry_ids": ["ledger-1"]}

    monkeypatch.setattr(stock_data, "_post_movement_rpc", fake_rpc)
    client = _client_for({"msnv": "2001", "role": "manager", "role_group": "Manager"})

    response = client.post("/api/stock-movements", json=_movement_payload())

    assert response.status_code == 200
    assert response.json() == {"ledger_entry_ids": ["ledger-1"]}
    assert captured["function_name"] == "post_warehouse_movement_weighted_average"
    assert captured["params"]["p_created_by"] == "2001"
    assert captured["params"]["p_quantity"] == 2


@pytest.mark.parametrize(
    ("status_code", "error", "expected_status"),
    [
        (400, {"code": "23514", "message": "insufficient stock"}, 409),
        (
            400,
            {
                "code": "P0001",
                "message": "Cannot determine weighted-average cost: no on-hand",
            },
            409,
        ),
        (409, {"code": "23505", "message": "conflict"}, 409),
        (400, {"code": "P0001", "message": "unexpected database failure"}, 502),
    ],
)
def test_stock_rpc_maps_business_conflicts_without_masking_service_errors(
    monkeypatch, status_code, error, expected_status
):
    response = httpx.Response(
        status_code,
        json=error,
        request=httpx.Request("POST", "https://staging.supabase.co/rest/v1/rpc/test"),
    )

    class FakeAsyncClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return False

        async def post(self, *_args, **_kwargs):
            return response

    monkeypatch.setattr(stock_data.httpx, "AsyncClient", lambda **_kwargs: FakeAsyncClient())

    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(stock_data._post_movement_rpc("post_warehouse_movement", {}))

    assert exc_info.value.status_code == expected_status


def test_manager_stock_post_requires_module_approval(monkeypatch):
    called = False

    async def deny(_user, _module):
        return {"can_approve": False}

    async def fake_rpc(*args, **kwargs):
        nonlocal called
        called = True

    monkeypatch.setattr(stock_data, "get_stock_permissions", deny)
    monkeypatch.setattr(stock_data, "_post_movement_rpc", fake_rpc)
    client = _client_for({"msnv": "2001", "role": "manager", "role_group": "Manager"})

    response = client.post("/api/stock-movements", json=_movement_payload())

    assert response.status_code == 403
    assert not called


@pytest.mark.parametrize(
    ("payload", "expected_kind", "expected_ids"),
    [
        (
            {"kind": "IN", "productId": "PART-1", "quantity": 2, "warehouseId": "WH-1"},
            "IN",
            ["ledger-in"],
        ),
        (
            {"kind": "OIL_OUT", "productId": "OIL-1", "quantity": 1, "warehouseId": "WH-1"},
            "OIL_OUT",
            ["ledger-oil"],
        ),
        (
            {
                "kind": "TRANSFER",
                "productId": "PART-1",
                "quantity": 3,
                "fromWarehouseId": "WH-1",
                "toWarehouseId": "WH-2",
            },
            "TRANSFER",
            ["ledger-out", "ledger-in"],
        ),
    ],
)
def test_manager_stock_post_supports_all_other_movement_kinds(
    monkeypatch, payload, expected_kind, expected_ids
):
    captured = {}

    async def fake_rpc(function_name, params):
        captured["function_name"] = function_name
        captured["params"] = params
        return {"ledger_entry_ids": expected_ids}

    monkeypatch.setattr(stock_data, "_post_movement_rpc", fake_rpc)
    client = _client_for({"msnv": "2001", "role": "manager", "role_group": "Manager"})

    response = client.post("/api/stock-movements", json=payload)

    assert response.status_code == 200
    assert response.json() == {"ledger_entry_ids": expected_ids}
    assert captured["function_name"] == "post_warehouse_movement_weighted_average"
    assert captured["params"]["p_movement_kind"] == expected_kind


def test_adjustment_requires_signed_nonzero_quantity_and_uses_basic_rpc(monkeypatch):
    captured = {}

    async def fake_rpc(function_name, params):
        captured["function_name"] = function_name
        captured["params"] = params
        return {"ledger_entry_ids": ["ledger-2"]}

    monkeypatch.setattr(stock_data, "_post_movement_rpc", fake_rpc)
    client = _client_for({"msnv": "1118", "role": "admin", "role_group": "Admin"})
    payload = {
        "kind": "ADJUSTMENT",
        "productId": "PART-1",
        "quantity": -3,
        "warehouseId": "WH-1",
        "legacyTransactionId": "INV-1:LINE-1",
    }

    response = client.post("/api/stock-movements", json=payload)

    assert response.status_code == 200
    assert captured["function_name"] == "post_warehouse_movement"
    assert captured["params"]["p_quantity"] == -3


@pytest.mark.parametrize("role_group", ["Duyệt", "Quản lý"])
def test_approver_group_can_post_stock(monkeypatch, role_group):
    called = False

    async def fake_rpc(*args, **kwargs):
        nonlocal called
        called = True
        return {"ledger_entry_ids": ["ledger-1"]}

    monkeypatch.setattr(stock_data, "_post_movement_rpc", fake_rpc)
    client = _client_for({"msnv": "2002", "role": "user", "role_group": role_group})

    response = client.post("/api/stock-movements", json=_movement_payload())

    assert response.status_code == 200
    assert called


def test_stock_post_rejects_missing_warehouse_before_rpc(monkeypatch):
    called = False

    async def fake_rpc(*args, **kwargs):
        nonlocal called
        called = True

    monkeypatch.setattr(stock_data, "_post_movement_rpc", fake_rpc)
    client = _client_for({"msnv": "1118", "role": "admin", "role_group": "Admin"})
    payload = _movement_payload()
    payload.pop("warehouseId")

    response = client.post("/api/stock-movements", json=payload)

    assert response.status_code == 422
    assert not called


def test_stock_post_rejects_transfer_to_same_warehouse(monkeypatch):
    called = False

    async def fake_rpc(*args, **kwargs):
        nonlocal called
        called = True

    monkeypatch.setattr(stock_data, "_post_movement_rpc", fake_rpc)
    client = _client_for({"msnv": "1118", "role": "admin", "role_group": "Admin"})
    payload = {
        "kind": "TRANSFER",
        "productId": "PART-1",
        "quantity": 1,
        "fromWarehouseId": "WH-1",
        "toWarehouseId": "WH-1",
    }

    response = client.post("/api/stock-movements", json=payload)

    assert response.status_code == 422
    assert not called
