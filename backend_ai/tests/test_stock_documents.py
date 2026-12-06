from fastapi import FastAPI
from fastapi.testclient import TestClient

from api import stock_documents
from auth.dependencies import get_current_user


def _client_for(user: dict[str, str]) -> TestClient:
    app = FastAPI()
    app.include_router(stock_documents.router)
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


def test_create_document_requires_add_permission(monkeypatch):
    calls = []

    async def fake_permissions(_user, _module):
        return _permissions()

    async def fake_request(method, resource, **kwargs):
        calls.append((method, resource, kwargs))
        return "doc-1"

    monkeypatch.setattr(stock_documents, "get_stock_permissions", fake_permissions)
    monkeypatch.setattr(stock_documents, "_supabase_request", fake_request)
    response = _client_for({"msnv": "2000", "role": "user", "role_group": "User"}).post(
        "/api/stock-documents",
        json={
            "documentType": "IN",
            "referenceNumber": "IN-1",
            "createdBy": "forged",
            "lines": [{"lineNo": 1, "productId": "PART-1", "quantity": 2}],
        },
    )

    assert response.status_code == 403
    assert calls == []


def test_create_document_uses_authenticated_identity(monkeypatch):
    captured = {}

    async def fake_permissions(_user, _module):
        return _permissions(can_add=True)

    async def fake_request(method, resource, **kwargs):
        captured.update(kwargs["payload"])
        return "doc-1"

    monkeypatch.setattr(stock_documents, "get_stock_permissions", fake_permissions)
    monkeypatch.setattr(stock_documents, "_supabase_request", fake_request)
    response = _client_for({"msnv": "2000", "role": "user", "role_group": "User"}).post(
        "/api/stock-documents",
        json={
            "documentType": "IN",
            "referenceNumber": "IN-1",
            "createdBy": "forged",
            "lines": [{"lineNo": 1, "productId": "PART-1", "quantity": 2}],
        },
    )

    assert response.status_code == 201
    assert response.json() == {"documentId": "doc-1"}
    assert captured["p_document"]["created_by"] == "2000"
    assert captured["p_lines"][0]["product_id"] == "PART-1"


def test_list_documents_embeds_lines_and_requires_module_view(monkeypatch):
    async def fake_permissions(_user, module):
        return _permissions(can_view=module == "nhap_kho")

    async def fake_request(method, resource, **kwargs):
        assert method == "GET"
        assert resource == "stock_documents"
        assert kwargs["params"]["document_type"] == "eq.IN"
        return [{
            "id": "doc-1",
            "document_type": "IN",
            "stock_document_lines": [{"line_no": 2}, {"line_no": 1}],
        }]

    monkeypatch.setattr(stock_documents, "get_stock_permissions", fake_permissions)
    monkeypatch.setattr(stock_documents, "_supabase_request", fake_request)
    response = _client_for({"msnv": "2000", "role": "user", "role_group": "User"}).get(
        "/api/stock-documents?documentType=IN"
    )

    assert response.status_code == 200
    assert [line["line_no"] for line in response.json()[0]["lines"]] == [1, 2]


def test_delete_document_is_limited_to_employee_1118(monkeypatch):
    calls = []

    async def fake_request(method, resource, **kwargs):
        calls.append((method, resource))
        return [{"document_type": "OUT"}]

    monkeypatch.setattr(stock_documents, "_supabase_request", fake_request)
    response = _client_for({"msnv": "2000", "role": "admin", "role_group": "Admin"}).delete(
        "/api/stock-documents/doc-1"
    )

    assert response.status_code == 403
    assert calls == []


def test_employee_1118_can_delete_stock_documents(monkeypatch):
    calls = []

    async def fake_request(method, resource, **kwargs):
        calls.append((method, resource))
        if resource == "stock_documents":
            return [{"document_type": "OUT"}]
        return True

    monkeypatch.setattr(stock_documents, "_supabase_request", fake_request)
    response = _client_for({"msnv": "1118", "role": "admin", "role_group": "Admin"}).delete(
        "/api/stock-documents/doc-1"
    )

    assert response.status_code == 204
    assert calls == [("GET", "stock_documents"), ("POST", "rpc/delete_stock_document")]


def test_workflow_audit_identity_is_set_by_backend(monkeypatch):
    calls = []

    async def fake_permissions(_user, _module):
        return _permissions(can_approve=True)

    async def fake_request(method, resource, **kwargs):
        calls.append((method, resource, kwargs))
        if resource == "stock_documents":
            return [{"document_type": "OUT"}]
        return True

    monkeypatch.setattr(stock_documents, "get_stock_permissions", fake_permissions)
    monkeypatch.setattr(stock_documents, "_supabase_request", fake_request)
    response = _client_for({"msnv": "2000", "role": "manager", "role_group": "Manager"}).post(
        "/api/stock-documents/doc-1/workflow",
        json={"status": "approved"},
    )

    assert response.status_code == 204
    assert calls[1][2]["payload"]["p_actor"] == "2000"
