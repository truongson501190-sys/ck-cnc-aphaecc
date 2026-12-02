import hmac
import re
from datetime import datetime, timedelta, timezone
from jose import jwt
import bcrypt
from typing import Optional, Dict, Any

from config.settings import settings

BCRYPT_MAX_PASSWORD_BYTES = 72

def verify_password(plain_password: str, hashed_password: str) -> bool:
    if not plain_password or not hashed_password:
        return False
    if not is_bcrypt_hash(hashed_password):
        return hmac.compare_digest(
            plain_password.encode("utf-8"),
            hashed_password.encode("utf-8"),
        )
    try:
        password_bytes = plain_password.encode("utf-8")
        if len(password_bytes) > BCRYPT_MAX_PASSWORD_BYTES:
            return False
        return bcrypt.checkpw(password_bytes, hashed_password.encode("ascii"))
    except (TypeError, ValueError):
        return False

def get_password_hash(password: str) -> str:
    password_bytes = password.encode("utf-8")
    if len(password_bytes) > BCRYPT_MAX_PASSWORD_BYTES:
        raise ValueError("Password exceeds bcrypt's 72-byte limit")
    return bcrypt.hashpw(password_bytes, bcrypt.gensalt()).decode("ascii")

def is_bcrypt_hash(password_hash: str) -> bool:
    return bool(re.match(r"^\$2[aby]\$\d{2}\$", password_hash))

def create_access_token(data: Dict[str, Any], expires_delta: Optional[timedelta] = None) -> str:
    if not settings.jwt_secret_key:
        raise RuntimeError("JWT_SECRET_KEY is not configured")
    to_encode = data.copy()
    expire = datetime.now(timezone.utc) + (
        expires_delta or timedelta(minutes=settings.access_token_expire_minutes)
    )
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)

def decode_token(token: str) -> Dict[str, Any]:
    if not settings.jwt_secret_key:
        raise RuntimeError("JWT_SECRET_KEY is not configured")
    return jwt.decode(token, settings.jwt_secret_key, algorithms=[settings.jwt_algorithm])