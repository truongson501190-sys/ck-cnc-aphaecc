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