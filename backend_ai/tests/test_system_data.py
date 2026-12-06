from fastapi import FastAPI
from fastapi.testclient import TestClient

from api import system_data
from auth.dependencies import get_current_user


def _client_for(user: dict[str, str]) -> TestClient:
    app = FastAPI()
    app.include_router(system_data.router)
    app.dependency_overrides[get_current_user] = lambda: user
    return TestClient(app)


def test_progress_write_requires_manager_or_admin(monkeypatch):
    called = False

    async def fake_request(*args, **kwargs):
        nonlocal called
        called = True

    monkeypatch.setattr(system_data, "_supabase_request", fake_request)
    client = _client_for({"msnv": "2000", "role": "user", "role_group": "User"})
    response = client.put(
        "/api/progress-tracking/progress-1",
        json={
            "id": "progress-1",
            "order_number": "ORDER-1",
            "product_code": "PART-1",
            "product_name": "Part",
            "operator": "Worker",
            "progress_percent": 20,
            "status": "on_track",
            "updated_at": "2026-11-29",
        },
    )

    assert response.status_code == 403
    assert not called


def test_progress_delete_is_limited_to_employee_1118(monkeypatch):
    called = False

    async def fake_request(*args, **kwargs):
        nonlocal called
        called = True

    monkeypatch.setattr(system_data, "_supabase_request", fake_request)
    client = _client_for({"msnv": "2000", "role": "admin", "role_group": "Admin"})

    response = client.delete("/api/progress-tracking/progress-1")

    assert response.status_code == 403
    assert not called


def test_employee_1118_can_delete_progress(monkeypatch):
    captured = {}

    async def fake_request(*args, **kwargs):
        captured["method"] = args[0]
        captured["table"] = args[1]
        captured["params"] = kwargs["params"]

    monkeypatch.setattr(system_data, "_supabase_request", fake_request)
    client = _client_for({"msnv": "1118", "role": "admin", "role_group": "Admin"})

    response = client.delete("/api/progress-tracking/progress-1")

    assert response.status_code == 204
    assert captured == {
        "method": "DELETE",
        "table": "progress_tracking",
        "params": {"id": "eq.progress-1"},
    }


def test_admin_can_save_system_settings(monkeypatch):
    captured = {}

    async def fake_request(*args, **kwargs):
        captured["method"] = args[0]
        captured["table"] = args[1]
        captured["payload"] = kwargs["payload"]

    monkeypatch.setattr(system_data, "_supabase_request", fake_request)
    client = _client_for({"msnv": "1118", "role": "admin", "role_group": "Admin"})
    response = client.put(
        "/api/system-settings",
        json={
            "settings": {
                "companyName": "CNC",
                "logoUrl": "",
                "currency": "VND",
                "theme": "light",
                "language": "vi",
                "emailConfig": {
                    "smtpServer": "smtp.example.com",
                    "port": "587",
                    "fromAddress": "noreply@example.com",
                },
                "backupConfig": {
                    "enabled": True,
                    "frequency": "daily",
                    "retentionDays": 30,
                },
            },
        },
    )

    assert response.status_code == 204
    assert captured["method"] == "POST"
    assert captured["table"] == "system_settings"
    assert captured["payload"]["id"] == "global"


def test_non_admin_cannot_read_system_settings():
    client = _client_for({"msnv": "2000", "role": "manager", "role_group": "Manager"})

    response = client.get("/api/system-settings")

    assert response.status_code == 403
