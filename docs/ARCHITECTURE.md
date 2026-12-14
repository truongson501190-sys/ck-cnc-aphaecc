# Architecture overview

## Frontend

The browser application is a React + TypeScript SPA built with Vite. `src/main.tsx` mounts `App`; `src/App.tsx` installs the router, React Query, tooltips, notifications, authentication, and lazy-loaded feature routes. Route paths are centralized in `src/modules/erp/routes.ts`, and guarded pages use `ProtectedRoute`.

Authentication is implemented by `src/contexts/AuthContext.tsx`. It loads employees and permissions through the employee and permission services, which query Supabase first and use local browser storage as a fallback. The active session is kept in `sessionStorage` or `localStorage` depending on Remember Me. Other features still use a mix of Supabase and browser storage; local storage has not been fully removed.

Feature code is organized under `src/modules/`, `src/features/`, and shared `src/components/`, `src/hooks/`, and `src/lib/`. For example, production planning UI lives under `src/modules/manufacturing/`, with extracted domain and parsing utilities in `src/features/production-plan/`.

## Supabase

The frontend accesses Supabase directly through its client modules. Browser configuration is supplied with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Without valid values, some services fall back to local storage; pages that require direct Supabase access may not be usable.

Database changes belong to `supabase/migrations/`. The two SQL files at the repository root are legacy setup material, not an alternative migration sequence; check `enable-supabase.cjs` for the current setup guidance.

## Optional Python AI service

`backend_ai/main.py` exposes the FastAPI service and its AI, learning, ERP import, and assistant routers. Its default port is 8002. `backend_ai/config/settings.py` loads environment configuration and sets data/model/log paths.

The AI service has a separate SQLite store at `backend_ai/data/erp_ai.db` and persistent Chroma data under `backend_ai/data/chroma`. Its ERP connector defaults to the mock adapter; Supabase is selected only when configured. Alembic reads `DATABASE_URL`, so its target should be checked independently rather than assumed to be the local SQLite store.

OCR and vision contain multiple engines and adapters. Keep their code and dependencies until the runtime path and benchmark results are reconciled. The unused layout analyzer and legacy `memor` store were moved to `backend_ai/archive/`; the active memory implementation remains under `backend_ai/engines/memory/`.

## Local utilities

`scripts/smoke.js` and `scripts/smoke.cjs` use the root `reset-localStorage.js` as a browser test fixture. It clears browser storage before seeding test state. `migrate.js` is a one-time local data migration; review its source and back up data before running it.
# Architecture — BC-kho-ckcnc

## 1. Tổng quan
Hệ thống quản lý kho + sản xuất CNC + AI OCR cho xưởng cơ khí.

## 2. Stack
| Layer | Công nghệ |
|---|---|
| **Frontend** | React 18 + Vite + TypeScript + Tailwind + shadcn/ui |
| **Backend AI** | FastAPI + Python 3.11 |
| **Database chính** | Supabase PostgreSQL |
| **Vector DB** | ChromaDB (cho RAG/chatbot) |
| **Deploy** | Vercel (frontend) |

> **Ghi chú:**
> - Quyền **Super Admin** (MSNV `1118`) được quản lý tập trung tại `@/lib/authRoles.ts` — không còn hardcode rải rác trong nhiều file.
> - **Vite** đã bỏ `optimizeDeps.noDiscovery` và thêm `include` cho các CJS transitive dep ⇒ fix lỗi named import (CJS).

## 3. Cấu trúc thư mục
- `src/modules/` — các module nghiệp vụ (warehouse, manufacturing, reports, system, master-data).
- `src/features/production-plan/` — domain & util của Kế hoạch sản xuất (calendar, machineCatalog, planConflict, excelParser).
- `src/components/ui/` — component shadcn/ui dùng chung (gồm `DateInput.tsx`).
- `src/lib/` — tiện ích & hằng số dùng chung (`authRoles.ts`, `permissions.ts`).
- `src/api/` — lớp truy cập dữ liệu (ví dụ `productionPlan.ts`).
- `supabase/migrations/` — migration schema Database.
- `backend_ai/` — dịch vụ AI (FastAPI), không import từ frontend.

## 4. Database
| Database | Vai trò | Khi nào dùng |
|---|---|---|
| Supabase PostgreSQL | Business data chính | Mọi CRUD từ frontend |
| SQLite | AI session log, cache | Backend AI runtime |
| ChromaDB | Vector embedding | RAG query cho chatbot |

### Migrations mới (Production Plan Pro)
| Migration | Thay đổi |
|---|---|
| `046_add_setup_hours_to_production_plans.sql` | Thêm `setup_hours` vào `production_plans` |
| `047_add_category_aliases_to_machines.sql` | Thêm `category`, `aliases` vào `machines` |
| `048_add_other_category_to_machines.sql` | Thêm `other` vào constraint category của `machines` |
| `049_add_auto_progress_to_plans.sql` | Thêm `auto_progress` vào `production_plans` |

## 5. Backend AI Engines
| Engine | Vai trò | Status |
|---|---|---|
| analytics | Phân tích dữ liệu | ✅ Đang dùng (5) |
| assistant | Chatbot | ✅ Đang dùng (2) |
| automation | Tự động hóa | ✅ Đang dùng (2) |
| brain | Interpreter | ✅ Đang dùng (1) |
| knowledge | Knowledge base | ✅ Đang dùng (1) |
| learning | Learning | ⚠️ Stub — chưa hoạt động |
| memory | Memory store | ✅ Đang dùng (4) |
| ocr | OCR | ✅ Đang dùng (1) |
| reasoning | Reasoning | ✅ Đang dùng (1) |
| validation | Validate | ✅ Đang dùng (1) |
| vision | Vision | ✅ Đang dùng (1) |
| pipeline.py | Pipeline xử lý document | ✅ Đang dùng (1) |

## 6. Data Flow
1. Import Excel → Frontend parse → Supabase
2. Upload PDF/ảnh → OCR engine → Parse → Supabase
3. Chatbot → Assistant engine → RAG ChromaDB → Trả lời
4. Production Plan → Frontend → Supabase → Backend AI (nếu cần)
5. **Auto Progress** → chạy hoàn toàn ở **Frontend** dựa trên Calendar + Actual Start; **không ghi DB hằng ngày** (chỉ ghi khi người dùng bấm Lưu).

## 7. Module Status
| Module | Status |
|---|---|
| Production Plan | ✅ Đang chạy — **Pro**: Setup Time (gá đặt); SSOT Progress (chỉ nhập `Qty Comp.`, tự suy ra Remaining và %); Auto Progress (tính % theo ngày làm việc thực tế từ Calendar + Actual Start, có checkbox bật/tắt, Hold thì đóng băng); Compact UI (column visibility, timeline tới 6 tháng); DatePicker định dạng `DD/MM/YYYY` (popup lịch) |
| Machines Management | ✅ Đang chạy — liên thông với Production Plan qua bảng `machines` (`category`/`aliases`) |
| Warehouse | ✅ Đang chạy |
| Stock Ledger | ✅ Đang chạy |
| Reports | ✅ Đang chạy |
| ERP Connector | ⚠️ Chưa tích hợp |
| Chatbot | ❓ Cần xác nhận |
| Learning | ❌ Stub |

## 8. Quy ước
- Master data → `src/modules/master-data/`
- Feature modules → `src/modules/<tên>/`
- Shared components → `src/components/`
- Backend AI → `backend_ai/` (không import từ frontend)
- Database schema → chỉ sửa qua `supabase/migrations/`

## 9. Deployment
- Frontend: Vercel
- Backend AI: Cần cấu hình riêng
- Database: Supabase cloud

## 10. Tài liệu
- `ROADMAP.md` — lộ trình phát triển
- `data-relationship-diagram.html` — ERD visualization
- `docs/_planning/` — planning docs

## 11. Tech Debt (việc cần làm tương lai)
- **Tích hợp Gantt Chart** — biểu đồ Gantt trực quan cho Kế hoạch sản xuất (hiện chỉ có bảng + dải timeline).
- **Tự động Cascade Scheduling khi lưu** — tự động xếp lịch nối đuôi trên máy (hiện phải bấm nút thủ công).
- **Dọn dẹp ESLint** — xử lý các cảnh báo/lỗi ESLint còn sót.

---
Cập nhật lần cuối: 2026-12-14
