# backend_ai/config/settings.py

import os
from pathlib import Path
from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict
from dotenv import load_dotenv

load_dotenv()

class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        extra="ignore",
        populate_by_name=True,
    )

    # Paths
    base_dir: Path = Path(__file__).parent.parent
    data_dir: Path = base_dir / "data"
    models_dir: Path = base_dir / "models"
    logs_dir: Path = base_dir / "logs"
    
    # OCR
    ocr_engine: str = "easyocr"
    ocr_lang: str = "vi"
    ocr_use_gpu: bool = False
    
    # Vision
    vision_model: str = "qwen2.5-vl"
    ollama_url: str = "http://localhost:11434"
    qwen_model_name: str = "qwen2.5-vl"
    enable_llm: bool = False
    
    # Database
    sqlite_path: Path = data_dir / "erp_ai.db"
    chroma_path: Path = data_dir / "chroma"
    
    # Cache
    cache_backend: str = "memory"
    redis_url: str = "redis://localhost:6379/0"
    cache_ttl: int = 3600

    # Confidence thresholds
    confidence_auto: float = 0.98
    confidence_suggest: float = 0.90
    confidence_manual: float = 0.90
    
    # ERP Connector
    erp_adapter: str = "mock"
    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""
    jwt_secret_key: str = ""
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 30
    postgresql_url: str = ""
    erp_api_url: str = ""
    erp_api_key: str = ""
    
    # Server
    host: str = "0.0.0.0"
    port: int = 8002
    cors_origins_str: str = Field(
        default="http://localhost:3000,http://localhost:3001,http://localhost:3002,http://localhost:5173,http://localhost:5174",
        validation_alias=AliasChoices("CORS_ORIGINS", "CORS_ORIGINS_STR"),
    )
    
    # Logging
    log_level: str = "INFO"
    
    @property
    def cors_origins(self):
        """Chuyển chuỗi CSV thành list"""
        return [item.strip() for item in self.cors_origins_str.split(",") if item.strip()]

settings = Settings()

# Tạo thư mục
for d in [
    settings.data_dir,
    settings.models_dir,
    settings.logs_dir,
    settings.data_dir / "images",
    settings.data_dir / "labels",
    settings.data_dir / "uploads",
]:
    d.mkdir(parents=True, exist_ok=True)

# In cấu hình nếu ở DEBUG
if settings.log_level == "DEBUG":
    print("=" * 60)
    print("🤖 ERP AI CONFIG")
    print("=" * 60)
    print(f"Data dir: {settings.data_dir}")
    print(f"ERP Adapter: {settings.erp_adapter}")
    print(f"CORS Origins: {settings.cors_origins}")
    print("=" * 60)