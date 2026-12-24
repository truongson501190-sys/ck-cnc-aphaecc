from typing import TypedDict

from fastapi import Depends, HTTPException
from fastapi.security import OAuth2PasswordBearer

from config.settings import settings
from core.security import decode_token
from jose import JWTError

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/auth/login")

class AuthenticatedEmployee(TypedDict):
    msnv: str
    role: str
    role_group: str

def get_current_user(token: str = Depends(oauth2_scheme)) -> AuthenticatedEmployee:
    if not settings.jwt_secret_key:
        raise HTTPException(status_code=503, detail="JWT authentication is not configured")
    try:
        payload = decode_token(token)
    except JWTError as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired token") from exc

    msnv = payload.get("sub")
    if not isinstance(msnv, str) or not msnv:
        raise HTTPException(status_code=401, detail="Invalid token")

    return {
        "msnv": msnv,
        "role": str(payload.get("role") or "user"),
        "role_group": str(payload.get("role_group") or ""),
    }

def require_delete_admin(
    user: AuthenticatedEmployee = Depends(get_current_user),
) -> AuthenticatedEmployee:
    if user["msnv"] != "1118":
        raise HTTPException(status_code=403, detail="Only employee 1118 may delete records")
    return user

def require_role(role_name: str):
    def dependency(user: AuthenticatedEmployee = Depends(get_current_user)):
        roles = {user["role"].casefold(), user["role_group"].casefold()}
        if role_name.casefold() not in roles:
            raise HTTPException(status_code=403, detail="Insufficient permissions")
        return user
    return dependency




# ============================================================
# Supabase JWT Auth (cho /api/ai/handwriting/*)
# ============================================================

import httpx as _httpx_supabase


async def get_current_user_supabase(
    token: str = Depends(oauth2_scheme),
) -> AuthenticatedEmployee:
    """
    Verify Supabase JWT bằng cách gọi Supabase Auth API.
    FE gửi Supabase session token → backend verify qua /auth/v1/user.
    """
    if not settings.supabase_url or not settings.supabase_anon_key:
        raise HTTPException(status_code=503, detail="Supabase chưa cấu hình")

    async with _httpx_supabase.AsyncClient(timeout=10.0) as client:
        resp = await client.get(
            f"{settings.supabase_url.rstrip('/')}/auth/v1/user",
            headers={
                "Authorization": f"Bearer {token}",
                "apikey": settings.supabase_anon_key,
            },
        )
        if resp.status_code != 200:
            raise HTTPException(
                status_code=401,
                detail=f"Invalid Supabase token ({resp.status_code})",
            )
        user = resp.json()

    metadata = user.get("user_metadata") or {}
    email = user.get("email") or ""
    user_id = user.get("id") or ""

    msnv = (
        metadata.get("msnv")
        or metadata.get("employee_id")
        or (email.split("@")[0] if "@" in email else "")
        or (user_id[:8] if user_id else "unknown")
    )

    return {
        "msnv": str(msnv),
        "role": str(metadata.get("role") or "user"),
        "role_group": str(metadata.get("role_group") or ""),
    }