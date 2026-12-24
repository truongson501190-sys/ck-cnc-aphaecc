# backend_ai/main.py

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from config.settings import settings
from auth.dependencies import get_current_user, get_current_user_supabase
from api.ai import router as ai_router
from api.learn import router as learn_router
from api.import_erp import router as import_router
from api.assistant import router as assistant_router
from api.system_data import router as system_data_router
from api.stock_data import router as stock_data_router
from api.stock_documents import router as stock_documents_router
from api.inventory_count import router as inventory_count_router
from api.report_data import router as report_data_router
from api.handwriting import router as handwriting_router
from auth.routes import router as auth_router

# ============================================================
# APP
# ============================================================

app = FastAPI(
    title="🤖 ERP AI",
    description="ERP AI - Vision, OCR, Brain, Memory, Learning, Knowledge, Automation, Analytics, Assistant",
    version="1.0.0"
)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ============================================================
# ROUTERS
# ============================================================

authenticated_api = [Depends(get_current_user)]
app.include_router(ai_router, dependencies=authenticated_api)
app.include_router(handwriting_router, dependencies=[Depends(get_current_user_supabase)])
app.include_router(learn_router, dependencies=authenticated_api)
app.include_router(import_router, dependencies=authenticated_api)
app.include_router(assistant_router, dependencies=authenticated_api)
app.include_router(system_data_router)
app.include_router(stock_data_router)
app.include_router(stock_documents_router)
app.include_router(inventory_count_router)
app.include_router(report_data_router)
app.include_router(auth_router)

# ============================================================
# ROOT & HEALTH
# ============================================================

@app.get("/")
async def root():
    return {
        "name": "🤖 ERP AI",
        "version": "1.0.0",
        "status": "running",
        "endpoints": {
            "health": "/health",
            "parse": "/api/ai/document/parse",
            "handwriting": "/api/ai/handwriting/read",
            "learn": "/api/ai/learn",
            "import": "/api/ai/import",
            "assistant_chat": "/assistant/chat",
            "assistant_stats": "/assistant/stats"
        }
    }

@app.get("/health")
async def health():
    return {"status": "healthy", "version": "1.0.0"}

# ============================================================
# RUN
# ============================================================

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "main:app",
        host=settings.host,
        port=settings.port,
        reload=True
    )