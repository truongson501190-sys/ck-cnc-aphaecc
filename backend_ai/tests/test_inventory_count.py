import asyncio

import httpx
import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from api import inventory_count, stock_data
from auth.dependencies import get_current_user

SESSION_ID = "00000000-0000-0000-0000-000000000001"


@pytest.mark.parametrize(("status_code", "expected_status"), [(400, 502), (409, 409)])
def test_supabase_request_maps_bad_request_and_conflict_separately(
    monkeypatch, status_code, expected_status
):
    class FakeAsyncClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def request(self, *_args, **_kwargs):
            request = httpx.Request(
                "GET",
                "https://staging.example/rest/v1/inventory_count_lines",
            )
            response = httpx.Response(status_code, request=request)
            response.raise_for_status()

    monkeypatch.setattr(inventory_count, "service_role_headers", lambda: {})
    monkeypatch.setattr(
        inventory_count.httpx,
        "AsyncClient",
        lambda **_kwargs: FakeAsyncClient(),
    )

    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(inventory_count._supabase_request("GET", "inventory_count_lines"))

    assert exc_info.value.status_code == expected_status


def _client_for(user: dict[str, str]) -> TestClient:
    app = FastAPI()
    app.include_router(inventory_count.router)
    app.dependency_overrides[get_current_user] = lambda: user
    return TestClient(app)


def _permissions(**overrides):
    values = {
        "can_view": False,
        "can_add": False,
        "can_edit": False,
        "can_delete": False,
        "can_approve": False,
    }
    values.update(overrides)
    return values


def test_create_count_requires_add_permission(monkeypatch):
    calls = []

    async def deny(_user, _module):
        return _permissions()

    async def fake_request(method, table, **kwargs):
        calls.append((method, table))
        return []

    monkeypatch.setattr(inventory_count, "get_stock_permissions", deny)
    monkeypatch.setattr(inventory_count, "_supabase_request", fake_request)
    response = _client_for({"msnv": "2000", "role": "user", "role_group": "User"}).post(
        "/api/inventory-count/sessions",
        json={
            "warehouseId": "KHO003",
            "lines": [{"productId": "PART-1", "countedQty": 4}],
        },
    )

    assert response.status_code == 403
    assert calls == []


def test_create_count_uses_server_identity_and_on_hand_snapshot(monkeypatch):
    calls = []

    async def allow_add(_user, _module):
        return _permissions(can_add=True)

    async def fake_request(method, table, **kwargs):
        calls.append((method, table, kwargs))
        if table == "v_stock_on_hand":
            return [{"product_id": "PART-1", "quantity_on_hand": "3.0000"}]
        if table == "inventory_count_sessions":
            return [{"id": SESSION_ID}]
        return None

    monkeypatch.setattr(inventory_count, "get_stock_permissions", allow_add)
    monkeypatch.setattr(inventory_count, "_supabase_request", fake_request)
    response = _client_for({"msnv": "2001", "role": "manager", "role_group": "Manager"}).post(
        "/api/inventory-count/sessions",
        json={
            "warehouseId": "KHO003",
            "createdBy": "forged",
            "lines": [{"productId": "PART-1", "countedQty": 4}],
        },
    )

    assert response.status_code == 422

    response = _client_for({"msnv": "2001", "role": "manager", "role_group": "Manager"}).post(
        "/api/inventory-count/sessions",
        json={
            "warehouseId": "KHO003",
            "lines": [{"productId": "PART-1", "countedQty": 4}],
        },
    )

    assert response.status_code == 201
    assert response.json() == {"sessionId": SESSION_ID}
    session_payload = next(
        kwargs["payload"]
        for _method, table, kwargs in calls
        if table == "inventory_count_sessions"
    )
    line_payload = next(
        kwargs["payload"]
        for _method, table, kwargs in calls
        if table == "inventory_count_lines"
    )
    assert session_payload["created_by"] == "2001"
    assert session_payload["status"] == "planned"
    assert line_payload[0]["system_qty"] == 3


def test_apply_count_requires_module_approval_before_database_access(monkeypatch):
    calls = []

    async def deny(_user, _module):
        return _permissions()

    async def fake_request(method, table, **kwargs):
        calls.append((method, table))
        return []

    monkeypatch.setattr(stock_data, "get_stock_permissions", deny)
    monkeypatch.setattr(inventory_count, "_supabase_request", fake_request)
    response = _client_for(
        {"msnv": "2001", "role": "manager", "role_group": "Manager"}
    ).post(f"/api/inventory-count/sessions/{SESSION_ID}/apply")

    assert response.status_code == 403
    assert calls == []


def test_apply_count_posts_only_variances_and_marks_session_posted(monkeypatch):
    requests = []
    movements = []

    async def allow(_user, _kind):
        return None

    async def fake_post(movement, _user):
        movements.append(movement)
        return {"ledger_entry_ids": ["ledger-1"]}

    async def fake_request(method, table, **kwargs):
        requests.append((method, table, kwargs))
        if method == "GET" and table == "inventory_count_sessions":
            return [{"id": SESSION_ID, "warehouse_id": "KHO003", "status": "planned"}]
        if method == "GET" and table == "inventory_count_lines":
            return [
                {"id": "line-1", "product_id": "PART-1", "variance_qty": "2.0000"},
                {"id": "line-2", "product_id": "PART-2", "variance_qty": "0.0000"},
            ]
        return None

    monkeypatch.setattr(inventory_count, "authorize_stock_movement", allow)
    monkeypatch.setattr(inventory_count, "post_authorized_stock_movement", fake_post)
    monkeypatch.setattr(inventory_count, "_supabase_request", fake_request)
    response = _client_for(
        {"msnv": "2001", "role": "manager", "role_group": "Manager"}
    ).post(f"/api/inventory-count/sessions/{SESSION_ID}/apply")

    assert response.status_code == 200
    assert response.json() == {"adjustedLines": 1}
    assert len(movements) == 1
    assert movements[0].kind == "ADJUSTMENT"
    assert movements[0].productId == "PART-1"
    assert movements[0].quantity == 2
    assert movements[0].documentId == SESSION_ID
    line_request = next(
        kwargs
        for method, table, kwargs in requests
        if method == "GET" and table == "inventory_count_lines"
    )
    assert "order" not in line_request["params"]
    update = next(
        kwargs
        for method, table, kwargs in requests
        if method == "PATCH" and table == "inventory_count_sessions"
    )
    assert update["payload"]["status"] == "posted"
