# auth/routes.py
import logging

import httpx
from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import OAuth2PasswordRequestForm
from pydantic import BaseModel

from config.settings import settings
from auth.dependencies import AuthenticatedEmployee, get_current_user, require_role
from core.supabase_rest import service_role_headers
from core.security import (
    create_access_token,
    get_password_hash,
    is_bcrypt_hash,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["auth"])
logger = logging.getLogger(__name__)

class UserCreate(BaseModel):
    email: str
    username: str
    password: str
    full_name: str = ""

EMPLOYEE_FIELDS = (
    "msnv,ho_ten,status,role,role_group,phong_ban,chuc_vu,email,password_hash"
)

async def _fetch_employee(
    client: httpx.AsyncClient,
    msnv: str,
) -> dict | None:
    headers = service_role_headers()
    try:
        response = await client.get(
            f"{settings.supabase_url.rstrip('/')}/rest/v1/employees",
            headers=headers,
            params={"msnv": f"eq.{msnv}", "select": EMPLOYEE_FIELDS},
        )
        response.raise_for_status()
        employees = response.json()
    except httpx.HTTPStatusError as exc:
        logger.error("Supabase employee lookup failed with HTTP %s", exc.response.status_code)
        raise HTTPException(
            status_code=502,
            detail="Employee authentication service failed",
        ) from exc
    except (httpx.RequestError, ValueError) as exc:
        logger.error("Supabase employee lookup could not be completed: %s", type(exc).__name__)
        raise HTTPException(
            status_code=502,
            detail="Employee authentication service unavailable",
        ) from exc

    if not isinstance(employees, list):
        raise HTTPException(status_code=502, detail="Invalid employee service response")
    return employees[0] if employees else None

def _public_employee(employee: dict) -> dict:
    return {
        key: employee.get(key)
        for key in (
            "msnv",
            "ho_ten",
            "status",
            "role",
            "role_group",
            "phong_ban",
            "chuc_vu",
            "email",
        )
    }

async def _upgrade_legacy_password(
    client: httpx.AsyncClient,
    msnv: str,
    password: str,
) -> None:
    headers = service_role_headers()
    headers["Prefer"] = "return=minimal"
    try:
        response = await client.patch(
            f"{settings.supabase_url.rstrip('/')}/rest/v1/employees",
            headers=headers,
            params={"msnv": f"eq.{msnv}"},
            json={"password_hash": get_password_hash(password)},
        )
        response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        logger.error("Legacy employee password upgrade failed with HTTP %s", exc.response.status_code)
        raise HTTPException(
            status_code=502,
            detail="Could not securely update employee credentials",
        ) from exc
    except httpx.RequestError as exc:
        logger.error("Legacy employee password upgrade could not be completed: %s", type(exc).__name__)
        raise HTTPException(
            status_code=502,
            detail="Could not securely update employee credentials",
        ) from exc

@router.post("/register", dependencies=[Depends(require_role("admin"))])
async def register(user_data: UserCreate):
    raise HTTPException(
        status_code=503,
        detail="Account registration is managed through the employee directory",
    )

@router.post("/login")
async def login(
    form_data: OAuth2PasswordRequestForm = Depends(),
):
    async with httpx.AsyncClient(timeout=10.0) as client:
        employee = await _fetch_employee(client, form_data.username)
        if not employee or employee.get("status") != "active":
            raise HTTPException(status_code=401, detail="Invalid MSNV or password")

        password_hash = employee.get("password_hash")
        if not isinstance(password_hash, str) or not verify_password(
            form_data.password,
            password_hash,
        ):
            raise HTTPException(status_code=401, detail="Invalid MSNV or password")

        if not is_bcrypt_hash(password_hash):
            await _upgrade_legacy_password(client, form_data.username, form_data.password)

    try:
        access_token = create_access_token(
            {
                "sub": employee["msnv"],
                "role": employee.get("role") or "user",
                "role_group": employee.get("role_group") or "",
            }
        )
    except RuntimeError as exc:
        raise HTTPException(
            status_code=503,
            detail="JWT authentication is not configured",
        ) from exc

    return {
        "access_token": access_token,
        "token_type": "bearer",
        "user": _public_employee(employee),
    }

@router.get("/me")
async def get_me(user: AuthenticatedEmployee = Depends(get_current_user)):
    async with httpx.AsyncClient(timeout=10.0) as client:
        employee = await _fetch_employee(client, user["msnv"])
    if not employee or employee.get("status") != "active":
        raise HTTPException(status_code=401, detail="Employee is inactive or unavailable")
    return _public_employee(employee)