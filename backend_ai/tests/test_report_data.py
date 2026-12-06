from fastapi import FastAPI
from fastapi.testclient import TestClient

from api import report_data
from auth.dependencies import get_current_user


def _client_for(user: dict[str, str]) -> TestClient:
    app = FastAPI()
    app.include_router(report_data.router)
    app.dependency_overrides[get_current_user] = lambda: user
    return TestClient(app)


def test_report_read_requires_module_view_permission(monkeypatch):
    async def fake_request(method, table, **kwargs):
        assert method == "GET"
        assert table == "user_permissions"
        return [{"can_view": False, "can_add": False, "can_edit": False, "can_delete": False, "can_approve": False}]

    monkeypatch.setattr(report_data, "_supabase_request", fake_request)
    response = _client_for({"msnv": "2000", "role": "user", "role_group": "User"}).get(
        "/api/reports/qc"
    )

    assert response.status_code == 403


def test_report_read_returns_rows_for_users_with_module_access(monkeypatch):
    async def fake_request(method, table, **kwargs):
        if table == "user_permissions":
            return [{"can_view": True, "can_add": False, "can_edit": False, "can_delete": False, "can_approve": False}]
        return [{"id": "qc-1", "result": "OK"}]

    monkeypatch.setattr(report_data, "_supabase_request", fake_request)
    response = _client_for({"msnv": "2000", "role": "user", "role_group": "User"}).get(
        "/api/reports/qc"
    )

    assert response.status_code == 200
    assert response.json() == [{"id": "qc-1", "result": "OK"}]


def test_report_create_uses_employee_identity_and_requires_add_permission(monkeypatch):
    calls = []

    async def fake_request(method, table, **kwargs):
        calls.append((method, table, kwargs))
        if table == "user_permissions":
            return [{"can_view": True, "can_add": True, "can_edit": False, "can_delete": False, "can_approve": False}]
        if method == "GET":
            return []
        return None

    monkeypatch.setattr(report_data, "_supabase_request", fake_request)
    response = _client_for({"msnv": "2000", "role": "user", "role_group": "User"}).post(
        "/api/reports/qc",
        json=[{
            "id": "qc-1",
            "ngay": "2026-11-30",
            "du_an": "Project",
            "inspected_quantity": 2,
            "result": "OK",
            "inspector": "Inspector",
            "created_by": "forged",
        }],
    )

    assert response.status_code == 422
    assert not any(method == "POST" for method, _, _ in calls)


def test_report_create_sets_audit_identity_server_side(monkeypatch):
    captured = {}

    async def fake_request(method, table, **kwargs):
        if table == "user_permissions":
            return [{"can_view": True, "can_add": True, "can_edit": False, "can_delete": False, "can_approve": False}]
        if method == "GET":
            return []
        captured.update(kwargs["payload"])
        return None

    monkeypatch.setattr(report_data, "_supabase_request", fake_request)
    response = _client_for({"msnv": "2000", "role": "user", "role_group": "User"}).post(
        "/api/reports/qc",
        json=[{
            "id": "qc-2",
            "ngay": "2026-11-30",
            "du_an": "Project",
            "inspected_quantity": 2,
            "result": "OK",
            "inspector": "Inspector",
        }],
    )

    assert response.status_code == 204
    assert captured["created_by"] == "2000"
    assert captured["id"] == "qc-2"
    assert "created_at" in captured
    assert "updated_at" in captured


def test_report_edit_requires_edit_permission(monkeypatch):
    calls = []

    async def fake_request(method, table, **kwargs):
        calls.append(method)
        if table == "user_permissions":
            return [{"can_view": True, "can_add": True, "can_edit": False, "can_delete": False, "can_approve": False}]
        return [{"id": "qc-1", "created_at": "2026-11-01T00:00:00+00:00", "created_by": "1000"}]

    monkeypatch.setattr(report_data, "_supabase_request", fake_request)
    response = _client_for({"msnv": "2000", "role": "user", "role_group": "User"}).post(
        "/api/reports/qc",
        json=[{"id": "qc-1", "result": "NG"}],
    )

    assert response.status_code == 403
    assert "POST" not in calls


def test_report_delete_is_limited_to_employee_1118(monkeypatch):
    calls = []

    async def fake_request(method, table, **kwargs):
        calls.append(method)

    monkeypatch.setattr(report_data, "_supabase_request", fake_request)
    response = _client_for({"msnv": "2000", "role": "admin", "role_group": "Admin"}).delete(
        "/api/reports/qc/qc-1"
    )

    assert response.status_code == 403
    assert calls == []


def test_employee_1118_can_delete_reports(monkeypatch):
    calls = []

    async def fake_request(method, table, **kwargs):
        calls.append((method, table))

    monkeypatch.setattr(report_data, "_supabase_request", fake_request)
    response = _client_for({"msnv": "1118", "role": "admin", "role_group": "Admin"}).delete(
        "/api/reports/qc/qc-1"
    )

    assert response.status_code == 204
    assert calls == [("DELETE", "qc_reports")]
