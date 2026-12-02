from core import supabase_rest


def test_service_role_headers_supports_secret_api_key(monkeypatch):
    monkeypatch.setattr(supabase_rest.settings, "supabase_url", "https://example.supabase.co")
    monkeypatch.setattr(supabase_rest.settings, "supabase_service_role_key", "sb_secret_test")

    assert supabase_rest.service_role_headers() == {"apikey": "sb_secret_test"}


def test_service_role_headers_keeps_legacy_service_role_jwt(monkeypatch):
    monkeypatch.setattr(supabase_rest.settings, "supabase_url", "https://example.supabase.co")
    monkeypatch.setattr(supabase_rest.settings, "supabase_service_role_key", "legacy-service-role-jwt")

    assert supabase_rest.service_role_headers() == {
        "apikey": "legacy-service-role-jwt",
        "Authorization": "Bearer legacy-service-role-jwt",
    }
