import asyncio
import logging
import os
import sys
from typing import Any, Dict, Optional

import httpx
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile

from config.settings import settings
from auth.dependencies import oauth2_scheme
from core.supabase_rest import service_role_headers

# Cho phép import handwriting_reader.py ở thư mục gốc project
# backend_ai/api/handwriting.py → .. → backend_ai/ → .. → D:\My Job\BC-kho-ckcnc\
PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from handwriting_reader import LocalHandwritingReader, OCRJSONParseError  # noqa: E402

router = APIRouter(prefix="/api/ai/handwriting", tags=["handwriting"])
logger = logging.getLogger(__name__)

async def _verify_supabase_access_token(token: str = Depends(oauth2_scheme)) -> Dict[str, Any]:
    """Validate the Supabase bearer token without using the backend-local JWT secret."""
    if not settings.supabase_url or not settings.supabase_anon_key:
        raise HTTPException(status_code=503, detail="Supabase token verification is not configured")
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            for attempt in range(2):
                try:
                    response = await client.get(
                        f"{settings.supabase_url.rstrip('/')}/auth/v1/user",
                        headers={
                            "apikey": settings.supabase_anon_key,
                            "Authorization": f"Bearer {token}",
                        },
                    )
                    break
                except httpx.RequestError as exc:
                    if attempt == 1:
                        raise
                    logger.warning(
                        "Supabase token verification request failed (%s); retrying once",
                        type(exc).__name__,
                    )
                    await asyncio.sleep(0.25)
    except httpx.RequestError as exc:
        logger.warning("Supabase token verification failed after retry (%s)", type(exc).__name__)
        raise HTTPException(status_code=503, detail="Unable to validate Supabase session") from exc
    if response.status_code == 401:
        raise HTTPException(status_code=401, detail="Invalid or expired Supabase token")
    if not response.is_success:
        logger.error("Supabase token verification returned HTTP %s", response.status_code)
        raise HTTPException(status_code=502, detail="Supabase token verification failed")
    try:
        user = response.json()
    except ValueError as exc:
        raise HTTPException(status_code=502, detail="Supabase returned an invalid auth response") from exc
    if not isinstance(user, dict) or not user.get("id"):
        raise HTTPException(status_code=401, detail="Invalid Supabase user session")
    return user

MAX_IMAGE_SIZE = 10 * 1024 * 1024  # 10 MB
MAX_LEARNED_CORRECTIONS = 15


async def _get_learned_corrections() -> list[dict[str, str]]:
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            response = await client.get(
                f"{settings.supabase_url.rstrip('/')}/rest/v1/ocr_learned_corrections",
                headers=service_role_headers(),
                params={
                    "select": "field_path,wrong_value,correct_value",
                    "doc_type": "eq.production_report",
                    "order": "count.desc,last_seen.desc",
                    "limit": str(MAX_LEARNED_CORRECTIONS),
                },
            )
            response.raise_for_status()
            rows = response.json()
            if not isinstance(rows, list):
                raise ValueError("Corrections response must be a list")
            return [
                {
                    "field_path": row["field_path"],
                    "wrong_value": row["wrong_value"],
                    "correct_value": row["correct_value"],
                }
                for row in rows
                if isinstance(row, dict)
                and all(key in row for key in ("field_path", "wrong_value", "correct_value"))
            ]
    except Exception as exc:
        logger.warning(
            "Unable to load OCR learned corrections; continuing without examples (%s)",
            type(exc).__name__,
            exc_info=True,
        )
        return []


def _get_reader() -> LocalHandwritingReader:
    provider = os.getenv("OCR_PROVIDER", "auto")
    gemini_key = os.getenv("GEMINI_API_KEY")
    gemini_model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
    gemini_timeout = int(os.getenv("GEMINI_TIMEOUT", "60"))
    return LocalHandwritingReader(
        ollama_url=os.getenv("OLLAMA_URL", "http://localhost:11434"),
        model=os.getenv("OLLAMA_VISION_MODEL", "qwen2.5vl:7b"),
        timeout=int(os.getenv("OLLAMA_TIMEOUT", "300")),
        provider=provider,
        gemini_api_key=gemini_key,
        gemini_model=gemini_model,
        gemini_timeout=gemini_timeout,
    )


@router.post("/read", dependencies=[Depends(_verify_supabase_access_token)])
async def read_handwriting(
    file: UploadFile = File(...),
    provider: Optional[str] = None,
) -> Dict[str, Any]:
    if not file.content_type or not file.content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="File phải là ảnh (image/*)")

    image_bytes = await file.read()
    if len(image_bytes) == 0:
        raise HTTPException(status_code=400, detail="File rỗng")
    if len(image_bytes) > MAX_IMAGE_SIZE:
        raise HTTPException(status_code=400, detail="Ảnh quá lớn (>10MB)")

    try:
        reader = _get_reader()
        corrections = await _get_learned_corrections()
        result = reader.doc_chu_viet_tay_bytes(
            image_bytes,
            corrections=corrections,
            provider=provider,
        )
        result["suggested_action"] = (
            "NEED_CONFIRMATION" if result.get("needs_confirmation") else "AUTO_IMPORT"
        )
        return result
    except OCRJSONParseError as exc:
        logger.error("OCR JSON parsing failed: %s", exc)
        raise HTTPException(
            status_code=422,
            detail="Không thể phân tích kết quả OCR. Vui lòng thử lại với ảnh rõ hơn.",
        ) from exc
    except ValueError as exc:
        logger.exception("OCR provider or configuration failed")
        message = " ".join(str(exc).split())
        api_key = os.getenv("GEMINI_API_KEY")
        if api_key:
            message = message.replace(api_key, "[redacted]")
        if message.startswith("Gemini request failed"):
            detail = f"OCR provider error: {message[:240]}"
        else:
            detail = f"OCR provider/configuration error ({type(exc).__name__})."
        raise HTTPException(
            status_code=502,
            detail=detail,
        ) from exc
    except Exception as exc:
        logger.exception("OCR request failed")
        raise HTTPException(
            status_code=500,
            detail="OCR không xử lý được ảnh. Vui lòng thử lại.",
        ) from exc
