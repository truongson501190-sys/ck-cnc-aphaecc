# ARCHITECTURE — ERP Kho CK-CNC

> Tài liệu kiến trúc hệ thống, rà soát trạng thái mã nguồn hiện tại (sau đợt refactor Atomicity / Cancel API / Audit Log và đợt nâng cấp **Production Plan Pro**).
> Vai trò: Senior Architect. Ngày lập: 2026-12-13. Cập nhật: 2026-12-14. Nhánh: `main` @ `4ae2d19c4`.

---

## 1. TỔNG QUAN KIẾN TRÚC

### 1.1 Tech stack

| Lớp | Công nghệ | Ghi chú |
|-----|-----------|---------|
| Frontend | React 19 + TypeScript 5.7 | SPA thuần client-side |
| Build tool | Vite 8.1.5 (rolldown + oxc) | Đã bỏ `noDiscovery: true` để tránh lỗi phục vụ CJS transitive dep |
| Routing | React Router DOM v7 | `React.lazy()` + `Suspense` cho mọi module |
| Data fetching | TanStack Query v5 | Cache + server-state |
| UI | TailwindCSS 3.4 + shadcn/ui (radix-ui) | `src/components/ui/*` |
| State | Zustand | `src/store/authStore.ts` |
| i18n | react-i18next | vi/en |
| Biểu đồ | recharts | Dashboard |
| Excel | xlsx (SheetJS) | Import/Export |
| Backend | Supabase Edge Functions (Deno) | 2 function: `employee-login`, `erp-api` |
| Database | PostgreSQL (Supabase) | PostgREST + RLS + RPC PL/pgSQL |
| Auth | Employee-based SSO (MSNV + bcrypt) | JWT tự phát hành, không dùng Supabase Auth UI |
| Hosting FE | Vercel | `https://ck-cnc-aphaecc.vercel.app` |
| Hosting BE | Supabase Cloud | Project ref `oxolhlkfezihtvtyjyxf` |
| CI/CD | Supabase CLI v3.5.0 | `supabase functions deploy`, `supabase migration list --remote` |

### 1.2 Sơ đồ luồng dữ liệu cơ bản

```
Browser (React SPA)
   │  fetch(`${SUPABASE_URL}/functions/v1/erp-api?path=<route>`)
   │  Header: Authorization: Bearer <JWT>, apikey: <anon>, x-client-msnv
   ▼
Edge Function  erp-api  (Deno)          Edge Function employee-login (Deno)
   │  - CORS allowlist / isDevOrigin        │  - xác thực MSNV + password (bcrypt)
   │  - Maintenance Mode guard              │  - phát hành JWT (EMPLOYEE_AUTH_SECRET)
   │  - JWT verify (msnv, role)             ▼
   ▼  - Service Role Key (ERP_SERVICE_ROLE_KEY)  ── session/JWT trả về client
Supabase PostgREST  /rest/v1/<table>
   │  - SELECT/INSERT/UPDATE (bảng)
   │  - POST /rpc/<function> (RPC PL/pgSQL)
   ▼
PostgreSQL
   - Tables + RLS
   - RPC (SECURITY DEFINER): post_stock_document_atomic, cancel_stock_document, ...
   - Triggers: audit (040), chặn âm kho (041)
```

Điểm cốt lõi: **mọi thao tác ghi kho đi qua `erp-api` (service role) → RPC PL/pgSQL**, không cho client gọi thẳng bảng. Frontend không giữ service role key.

---

## 2. DATABASE SCHEMA & LOGIC

### 2.1 Các bảng chính

**Kho / tồn kho**
- `stock_documents` — Phiếu kho (header): loại phiếu, kho, trạng thái `status` + `workflow_status`, `posted_at`.
- `stock_document_lines` — Dòng chi tiết phiếu: `product_id`, `quantity`, `line_no`.
- `stock_ledger` — Sổ cái tồn kho (bút toán ghi sổ): nguồn dữ liệu gốc cho mọi báo cáo tồn/giá trị. Có cột actor + device (audit 040).
- `warehouses` — Danh mục kho.
- `inventory_count_sessions` — Phiên kiểm kê (header).
- `inventory_count_lines` — Dòng kiểm kê (số hệ thống vs số thực tế).
- `tool_returns` / `tool_return_items` — Phiếu trả công cụ.

**Danh mục (master data)**
- `machines`, `projects`, `categories`, `tools`, `customers`, `suppliers`, `employees`.

**Người dùng & phân quyền**
- `users`, `user_permissions`, `roles_permissions`, `user_records`, `employee_auth_sessions` (036).

**Sản xuất / báo cáo**
- `production_reports`, `production_plans`, `maintenance_reports`, `machine_downtime`, `qc_reports`, `reports`, `progress_tracking`.

**Hệ thống**
- `audit_logs` (014) — Nhật ký thao tác (before/after, actor, device).
- `system_settings` (021) — Cấu hình hệ thống (bao gồm Maintenance Mode phía DB).

### 2.2 Các View quan trọng

| View | Mục đích |
|------|----------|
| `v_stock_on_hand` | Tồn kho hiện tại theo sản phẩm/kho (tổng hợp từ ledger) |
| `v_stock_on_hand_product` | Tồn kho theo góc nhìn sản phẩm |
| `v_stock_valuation` | Giá trị tồn kho (giá vốn bình quân gia quyền) |
| `v_low_stock_alert` | Cảnh báo tồn dưới định mức |
| `v_tool_consumption_by_machine` | Tiêu hao công cụ theo máy |
| `v_tool_consumption_by_project` | Tiêu hao công cụ theo dự án |

### 2.3 TẤT CẢ RPC (hàm SQL) hiện có

> Tất cả hàm ghi (post/cancel/count) là `SECURITY DEFINER`; hầu hết đã REVOKE khỏi `PUBLIC/anon/authenticated` và GRANT cho `service_role` (migrations 025/030/031/033/037/038/045).

**Ghi sổ kho (trọng tâm)**
- `post_stock_document_atomic(p_document_id TEXT) → JSONB` **(045, mới)** — Ghi sổ **toàn bộ** một phiếu kho trong **một transaction all-or-nothing**. Khóa phiếu `FOR UPDATE`, idempotency guard (đã `posted`/đã có ledger → lỗi), kiểm tra trạng thái hợp lệ, bắt buộc header `x-client-msnv` (không fallback `created_by`), loop từng dòng gọi `post_warehouse_movement_weighted_average`, cập nhật `workflow_status` (`IN→received`, còn lại `→transferred`). Bất kỳ dòng lỗi (VD âm kho) ⇒ rollback toàn bộ.
- `post_warehouse_movement(...)` — Ghi 1 bút toán kho, có idempotency + kiểm tra âm kho.
- `post_warehouse_movement_weighted_average(...)` — Như trên nhưng tự áp **giá vốn bình quân gia quyền**; map loại IN/OUT/OIL_OUT/TRANSFER.
- `post_stock_movement(...)` — Biến thể ghi bút toán (001/011).
- `get_on_hand(...)` — Truy vấn tồn kho nhanh theo sản phẩm/kho.
- `post_inventory_count(...)` (**015 / 037 / 040**) — Ghi kết quả kiểm kê thành bút toán điều chỉnh; bản 037 siết bảo mật, bản 040 gắn actor/device.
- `cancel_stock_document(p_document_id TEXT, ...)` (**043 / 044**) — Hủy phiếu theo cơ chế **reversal** (sinh bút toán đảo, KHÔNG xóa dữ liệu). Bản 044 chuyển `p_document_id` sang TEXT.

**Định giá / lịch sử giá**
- `get_stock_valuation_at(...)` — Giá trị tồn tại một thời điểm.
- `get_valuation_history(...)` — Lịch sử định giá theo thời gian.

**Phiếu kho (CRUD bảo mật)**
- `create_stock_document(...)`, `update_stock_document(...)`, `update_stock_document_workflow(...)`, `delete_stock_document(...)` (**033**).
- `enforce_delete_by_employee_1118(...)` (**039**) — Hàm/trigger giới hạn quyền xóa chỉ cho quản trị (MSNV 1118).

**Audit / bảo vệ**
- `audit_trigger_fn()` (**014**) — Hàm trigger audit chung, gắn động vào bảng.
- `capture_stock_ledger_actor_device()` (**040**) — Trigger ghi nhận actor (`x-client-msnv`) + device vào `stock_ledger`.
- `prevent_negative_stock_ledger_entry()` (**041**) — Trigger chặn bút toán làm âm kho.

**Báo cáo / đồng bộ**
- `get_inventory_report(...)` (**042**) — RPC báo cáo tồn kho (server-side, dùng cho phân trang xuất Excel).
- `sync_master_data_*` (**022 / 023**) — Đồng bộ cột camel_case / tương thích master data.
- `record_tool_return(...)` (**013**) — Ghi phiếu trả công cụ.

### 2.4 Trigger quan trọng

| Trigger | Migration | Chức năng |
|---------|-----------|-----------|
| Audit trigger (động) | 014 | Ghi `audit_logs` mọi thay đổi trên bảng được gắn |
| `stock_ledger_capture_actor_device` | 040 | Chụp **ai (MSNV)** + **thiết bị nào** vào từng bút toán ledger |
| `stock_ledger_prevent_negative_balance` | 041 | **Chặn âm kho** — ném lỗi nếu bút toán làm tồn < 0 |
| `restrict_delete_to_employee_1118` | 039 | Chỉ MSNV 1118 (quản trị) được xóa bản ghi nhạy cảm |
| `sync_master_data_*` | 022/023 | Đồng bộ/chuẩn hóa dữ liệu master |

### 2.5 Migration 046–049 (Production Plan Pro)

| Migration | Thay đổi | Ghi chú |
|-----------|----------|---------|
| `046_add_setup_hours_to_production_plans.sql` | `production_plans.setup_hours NUMERIC(18,4) DEFAULT 0` | Thời gian gá đặt (setup) của mỗi Job |
| `047_add_category_aliases_to_machines.sql` | `machines.category TEXT` + `machines.aliases TEXT[]` | Phân loại máy (`large`/`small`/`portable`) + tên viết tắt/bí danh; seed 34 máy từ `MACHINE_CATALOG` (FE), khớp theo `ma_may` nên chạy lại vẫn an toàn |
| `048_add_other_category_to_machines.sql` | Nới constraint `machines_category_check` | Thêm phân loại thứ 4 `other` (Máy Khác) |
| `049_add_auto_progress_to_plans.sql` | `production_plans.auto_progress BOOLEAN DEFAULT FALSE` | Cờ bật/tắt Tự động tính tiến độ theo thời gian cho từng Job |

---

## 3. BACKEND (Edge Functions & API)

Chỉ có **2 Edge Function**: `employee-login` (đăng nhập) và `erp-api` (API nghiệp vụ). `erp-api` dispatch theo **query param `?path=`** (không phải path thật), do gateway Supabase luôn gọi `/functions/v1/erp-api`.

### 3.1 Các endpoint trong `erp-api` (`supabase/functions/erp-api/index.ts`)

**Auth / quyền**
- `GET  /auth/me` — Lấy thông tin nhân viên hiện tại từ JWT.
- `GET  /auth/permissions` — Danh sách quyền của user.

**Phiếu kho**
- `GET  /api/stock-documents` — Danh sách phiếu (hỗ trợ **server-side pagination** + lọc).
- `POST /api/stock-documents` — Tạo phiếu.
- `POST /api/stock-documents/{id}/post` **(mới)** — Ghi sổ phiếu: gọi RPC `post_stock_document_atomic`, set header `x-client-msnv` từ JWT.
- `GET  /api/stock-documents/{id}` — Chi tiết phiếu.
- (Workflow) cập nhật trạng thái duyệt/treo/hoàn tất theo workflow.

**Bút toán & hủy**
- `POST /api/stock-movements` — Ghi một bút toán kho đơn lẻ.
- `POST /api/cancel-document` **(mới)** — Hủy phiếu (reversal) qua RPC `cancel_stock_document`.

**Kiểm kê**
- `GET/POST /api/inventory-count/sessions` — Phiên kiểm kê.

**Nhân sự / phân quyền**
- `GET /api/employees`, `GET /api/user-permissions`.
- `GET /api/reports` — Báo cáo.
- `GET /api/progress-tracking`.

**Audit & hệ thống**
- `GET  /api/audit-logs` **(mới)** — Truy vấn `audit_logs` (ai làm / thiết bị / before-after).
- `GET/PUT /api/system-settings` — Cấu hình hệ thống.

### 3.2 Cơ chế bảo mật

- **JWT**: `employee-login` phát hành JWT ký bằng `EMPLOYEE_AUTH_SECRET`; `erp-api` verify JWT để lấy `msnv`/`role` và set header `x-client-msnv` khi gọi RPC (đảm bảo "người ghi sổ ≠ người tạo phiếu" được ghi nhận đúng).
- **Service Role Key**: `erp-api` dùng `ERP_SERVICE_ROLE_KEY` để gọi PostgREST/RPC với quyền bypass RLS. Client **không bao giờ** giữ key này.
- **RLS**: bật trên bảng; các RPC ghi được REVOKE khỏi `PUBLIC/anon/authenticated`, chỉ `service_role` gọi được ⇒ không thể bypass qua anon key.
- **Maintenance Mode**: đọc từ secret `MAINTENANCE_MODE` (biến `isMaintenanceMode` / `shouldBlockForMaintenance` trong `erp-api/maintenance.ts`); khi bật, chặn các request ghi.
- **CORS**: allowlist qua `ALLOWED_ORIGINS` + helper `isDevOrigin` (regex cho mọi localhost/loopback/IP LAN ở mọi port) ⇒ tránh lỗi khi Vite đổi port (`strictPort: false`). Không kèm `Origin` (server-to-server) luôn được phép.
- **Giới hạn xóa**: trigger 039 chỉ cho MSNV 1118 xóa bản ghi nhạy cảm.

### 3.3 Secrets cần thiết

| Secret | Vai trò |
|--------|---------|
| `SUPABASE_URL` | URL project Supabase (auto-inject) |
| `ERP_SERVICE_ROLE_KEY` | Service role key cho `erp-api` (bypass RLS) |
| `SUPABASE_PUBLISHABLE_KEYS` | JSON chứa key publishable (lấy `.default`) — thay thế dần cho key anon |
| `SUPABASE_ANON_KEY` | Legacy anon key (fallback nếu không có `SUPABASE_PUBLISHABLE_KEYS`) |
| `EMPLOYEE_AUTH_SECRET` | Khóa ký/verify JWT đăng nhập nhân viên |
| `ALLOWED_ORIGINS` | Danh sách origin cho CORS (mặc định trong code + override bằng secret) |
| `MAINTENANCE_MODE` | Bật/tắt chế độ bảo trì |

Helper đọc key: `supabase/functions/_shared/supabaseKeys.ts` (`getSupabaseKey`, `getServiceRoleKey`).

### 3.4 Mapping cột mới của Kế hoạch sản xuất

Dữ liệu Production Plan ghi/đọc **trực tiếp qua Supabase client** (`src/api/productionPlan.ts`) — **không** đi qua `erp-api` (khác với các thao tác ghi kho). Hai hàm `planToDb` / `rowToPlan` là điểm mapping duy nhất, phải cập nhật đồng thời khi thêm cột:

- `setup_hours` ⇄ `setupHours` (046) — giờ gá đặt.
- `auto_progress` ⇄ `autoProgress` (049) — cờ bật Auto Progress.
- Cột cũ vẫn giữ: `plan_date` ⇄ `startDate`, `planned_qty` ⇄ `qty`, `actual_qty` ⇄ `qtyCompleted`, `shift_key` ⇄ `shift`, `part_no`/`part_name`, `status`, `notes`.
- `machine_downtime` map `from_date`/`to_date`/`reason` ⇄ `startDate`/`endDate`/`note`.

---

## 4. FRONTEND & TÍNH NĂNG

### 4.1 Các trang (routes)

Routing: `src/App.tsx` (React.lazy + Suspense) + `src/modules/erp/routes.ts`.

**Nhập liệu kho** (`src/modules/warehouse/pages/`)
- Nhập kho — `/warehouse/import`
- Xuất kho — `/warehouse/export`
- Chuyển kho — `/warehouse/transfer`
- Xuất vật tư tiêu hao / Xuất dầu — `/warehouse/oil`
- Kiểm kê — `/warehouse/inventory-count`
- Thẻ kho — `/warehouse/stock-card`
- Lịch sử giao dịch — `/warehouse/transaction-history` (+ biến thể phân trang `TransactionHistoryPaged`)
- Trả công cụ — `ToolReturns`
- Báo cáo tiêu hao công cụ — `ToolConsumptionReport`

**Báo cáo** (`src/modules/reports/pages/`)
- Tổng quan — `DashboardSummary`
- Báo cáo bảo trì — `MaintenanceReport`, QC — `QCReport`
- Giá trị tồn kho — `/reports/warehouse-valuation` (`InventoryValuationReport`)

**Hệ thống** (`src/modules/system/pages/`)
- Phân quyền — `Roles`
- Nhật ký thao tác — `AuditLog`
- Sao lưu/Phục hồi — `BackupRestore`
- Cấu hình — `SystemSettings`

**Khác**: `src/pages/LoginPage.tsx` (`/login`), `Index.tsx` (`/`), `UserManagement.tsx`; các module `master-data`, `manufacturing`, `account`.

### 4.2 Tính năng "Pro"

- **Server-side Pagination** — `src/api/stockLedger.ts` (`listMovementsPage`), `src/api/stockDocument.ts` (`listDocumentsPage`), trang `TransactionHistoryPaged`. (`ReportTable.tsx` vẫn là client-side.)
- **Export Excel theo batch 1000** — `src/utils/exportToExcel.ts`: `EXCEL_EXPORT_BATCH_SIZE = 1000`, dùng `xlsx`, loop `fetchPage` + callback `onProgress`.
- **Lọc ngày** — `MovementFilter { fromDate, toDate }`, helper `dateBoundary()`.
- **Lọc trạng thái** — `WorkflowStatus = draft | pending | approved | transferred | received | rejected | posted | cancelled`.
- **Badge UI** — `src/components/ui/badge.tsx` (cva variants) dùng hiển thị trạng thái phiếu.
- **Progress bar** — Chưa có component dùng chung; hiện dùng tiến trình dạng text khi export và `src/features/ocr/components/AILearningProgress.tsx`.

### 4.3 Cơ chế phân quyền (RBAC)

- Định nghĩa cờ quyền: `src/lib/permissions.ts` — `PermissionFlag { view, add, edit, delete, approve, export }`, `PERMISSION_KEYS` (30+), `PERMISSION_GROUPS/LABELS`.
- Dịch vụ: `src/services/permissionService.ts`.
- Kiểm tra: `src/contexts/AuthContext.tsx` (`hasPermission`), hook `src/hooks/usePermission.ts`.
- Bảo vệ route: `src/shared/layout/ProtectedRoute.tsx` (`requiredRole` / `requiredModule`).
- **Bypass super admin**: MSNV `1118` được toàn quyền — đã gom về một hằng số dùng chung `src/lib/authRoles.ts` (thay cho việc hardcode rải rác trước đây).

### 4.4 Các file vừa sửa để fix lỗi màn hình trắng

- `src/supabase.ts` — Sửa cách đọc biến môi trường: `import.meta.env.VITE_SUPABASE_URL ?? (typeof __SUPABASE_URL__ !== 'undefined' ? __SUPABASE_URL__ : '')` (tương tự cho anon key) ⇒ tránh crash khi biến không được inject.
- `vite.config.ts` — **Bỏ `optimizeDeps.noDiscovery: true`**, thêm `include` cho các CJS transitive dep (`cookie`, `set-cookie-parser`, `void-elements`, `use-sync-external-store/shim`), `holdUntilCrawlEnd: false` ⇒ hết lỗi named import.
- `src/modules/system/pages/AuditLog.tsx` — Ổn định trang Nhật ký thao tác.

### 4.5 Tính năng "Pro" — Module Kế hoạch sản xuất (Production Plan Pro)

Trang chính: `src/modules/manufacturing/pages/ProductionPlan.tsx`; domain/util tách sang `src/features/production-plan/`.

- **Setup Time (gá đặt)** — Mỗi Job có trường `setupHours`; `Total Time (h) = setupHours + qty × Time/pc` và bị **khóa read-only** (tự tính). Setup được cộng vào số giờ cần xếp lịch nhưng **không double-count** (các hàm tính lịch/tự động tiến độ chỉ dùng `totalHours` đã gồm Setup).
- **SSOT tiến độ** — Chỉ nhập `Qty Comp.` (`qtyCompleted`) là nguồn gốc; `Remaining = qty − qtyCompleted` và `%` được **tự suy ra** (hàm `normalizePlanQuantities`). Không cho nhập tay `%`/`Remaining`.
- **Auto Progress** — Bật/tắt bằng checkbox theo từng Job (`autoProgress`). Khi bật: `% = elapsedDays / totalDays` theo **ngày làm việc thực tế** (tôn trọng lịch ca máy, skip Sunday, lịch ngừng máy), dùng **cùng một mốc** `start = actualStart || startDate` cho cả tử số lẫn mẫu số. Job `Hold` bị **đóng băng**. Chỉ recompute ở tầng View; tới khi bấm **Lưu** mới ghi con số Auto hiện tại xuống DB.
- **Compact UI** — Ẩn/hiện cột (lưu `localStorage`), click header nhóm máy để lọc, dải timeline co giãn lên tới **6 tháng**.
- **Date Input** — Component dùng chung `src/components/ui/DateInput.tsx` (bọc `Input` trong `Popover` + `Calendar`): hiển thị `DD/MM/YYYY`, lưu ISO `yyyy-MM-dd`, có **popup lịch** và vẫn cho gõ tay.

---

## 5. TÍNH TOÀN VẸN DỮ LIỆU & AUDIT

### 5.1 Chặn âm kho (Atomicity)

- **Trigger 041** `prevent_negative_stock_ledger_entry` chặn ở tầng DB mọi bút toán khiến tồn kho < 0.
- **RPC 045** `post_stock_document_atomic` gộp toàn bộ phiếu vào **1 transaction**: khóa phiếu `FOR UPDATE`, ghi tuần tự từng dòng; nếu bất kỳ dòng nào vi phạm (âm kho, lỗi dữ liệu) ⇒ **rollback toàn bộ**, không còn cảnh dữ liệu lệch do ghi từng dòng rồi dừng giữa chừng.
- **Idempotency**: guard theo `posted_at`/`status='posted'`/đã tồn tại ledger entry ⇒ gọi post lặp không nhân đôi bút toán.

### 5.2 Audit Trail (ai làm, thiết bị nào)

- **Trigger 040** `capture_stock_ledger_actor_device` ghi `x-client-msnv` (do `erp-api` set từ JWT) + thông tin thiết bị vào từng bút toán `stock_ledger`.
- **Trigger audit 014** ghi `audit_logs` (before/after) cho các thay đổi bảng.
- **RPC 045** bắt buộc có header `x-client-msnv`, **không fallback `created_by`** ⇒ đảm bảo "người ghi sổ" luôn được xác thực, tách biệt khỏi "người tạo phiếu".
- Truy vấn qua endpoint `GET /api/audit-logs`.

### 5.3 Hủy phiếu (Reversal)

- `cancel_stock_document` (043/044) **không xóa dữ liệu**; thay vào đó sinh bút toán **đảo** (reversal) để bù trừ, giữ nguyên lịch sử.
- Frontend gọi qua `POST /api/cancel-document`; trạng thái phiếu chuyển `cancelled`.

### 5.4 Đẩy lùi FinishDate theo tiến độ nhập tay (Finite Capacity)

Khi người dùng nhập `Qty Comp.` thủ công (sửa inline) hoặc bấm Lưu form, hệ thống **tính lại FinishDate theo số giờ còn lại** thay vì giữ nguyên ngày kế hoạch:

```text
remainingHours = ((qty − qtyCompleted) / qty) × totalHours      // totalHours đã bao gồm Setup
finishDate     = calculateFinishDateForPlan({ startDate: actualStart || startDate,
                                              requiredHours: remainingHours, machine, shift, … })
```

- Áp dụng ở `handleInlineUpdate` và `handleSaveSubmit` (`ProductionPlan.tsx`).
- Hệ quả Finite-Capacity: **giảm** Qty Comp. ⇒ còn nhiều giờ máy hơn ⇒ FinishDate bị **đẩy lùi (muộn hơn)**; **tăng** Qty Comp. ⇒ FinishDate kéo về trước. Đây là cơ chế tránh "Job xong sớm giả tạo" khi còn việc chưa làm.

---

## 6. TRẠNG THÁI HIỆN TẠI

### 6.1 Migration

- Tổng số file migration: **001 → 049** (`supabase/migrations/`).
- Đã xác nhận bằng `supabase migration list --remote`: **001–045 có ở CẢ local và remote** ⇒ Production đã chạy đến **045**.
- Migration **046–049** (Production Plan Pro, xem mục 2.5) là mới nhất: `049_add_auto_progress_to_plans.sql`. ⚠️ Nhóm này hiện **chỉ có ở local** — cần chạy `supabase db push` (hoặc dán SQL vào Supabase SQL Editor) để áp lên remote.

### 6.2 File có thay đổi cục bộ (chưa commit/push)

Đã sửa (Modified):
- `BC-kho-ckcnc.code-workspace`
- `src/api/stockDocument.ts`
- `src/modules/system/pages/AuditLog.tsx`
- `src/supabase.ts`
- `supabase/functions/employee-login/index.ts`
- `supabase/functions/erp-api/index.ts`
- `vite.config.ts`

Chưa được track (Untracked):
- `docs/SYSTEM_HANDOVER.md`
- `supabase/migrations/045_post_stock_document_atomic.sql`
- `supabase/rollback/045_rollback.sql`

> Lưu ý: 2 Edge Function đã được `deploy --yes` lên remote (đang chạy bản mới), nhưng mã nguồn tương ứng **chưa commit** vào git.

Commit gần nhất: `4ae2d19c4 refactor: apply server-side pagination, unified reject dialog, and shared Excel import`.

### 6.3 Tình trạng test

- **Mock test**: `npm run test:stock:mock` → `node --test scripts/stock-movements.mock.test.mjs` (kiểm thử luồng ghi bút toán kho ở mức mock).
- **TypeScript check**: `tsconfig` hiện tại **chưa có script `typecheck` riêng** trong `package.json` (chỉ có `dev/build/preview` + `test:stock:mock`). `vite build` đóng vai trò kiểm tra build.
- Diagnostics trên các file vừa sửa (edge functions): `erp-api/index.ts` còn **6 lỗi có sẵn từ trước** (thiếu type Deno / `npm:bcryptjs`), không phát sinh lỗi mới; `employee-login` 0 lỗi.

---

## 7. ĐIỂM CẦN CẢI THIỆN (Tech Debt / Known Issues)

### 7.1 Bảo mật & cấu hình
- **Secret `ALLOWED_ORIGINS`** hiện đang giữ bản mở rộng (có thêm origin dev). Cân nhắc khôi phục về **production-only** nếu muốn siết chặt.
- **`strictPort` chưa bật**: Vite nhảy port (3000→3001→3003) khiến phải xử lý CORS phức tạp. Có thể đặt `server.strictPort: true` để ổn định.

### 7.2 Chất lượng mã
- **~20 lỗi ESLint** còn tồn (chủ yếu cảnh báo/định kiểu), chưa được dọn.
- **`erp-api/index.ts` còn 6 lỗi type có sẵn** liên quan Deno/`npm:bcryptjs` (cần cấu hình `deno.json`/types để sạch).
- **Không có script typecheck độc lập**; nên thêm `tsc --noEmit` vào CI.

### 7.3 Nghiệp vụ / tính toán
- **Chưa tính giá FIFO** — hiện chỉ dùng **giá vốn bình quân gia quyền** (`post_warehouse_movement_weighted_average`). Nếu cần FIFO sẽ phải bổ sung lớp tính giá theo lô.
- **Progress bar chưa có component dùng chung** — nên tách `components/ui/progress` và dùng thống nhất cho export/import.
- **`ReportTable.tsx` vẫn client-side** — chưa chuyển sang server-side pagination như các trang giao dịch.
- **Kiểm thử**: hiện chỉ có mock test cho stock movement; **chưa có integration/e2e test** cho luồng post/cancel/audit thực tế trên DB.

### 7.4 Module Kế hoạch sản xuất (Production Plan Pro)
- **Chưa có Gantt chart** — mới có bảng danh sách + dải timeline ngày, chưa trực quan hóa chồng lấn/thứ tự giữa các Job trên cùng máy.
- **Chưa tự động cascade khi lưu** — việc xếp lịch nối đuôi trên một máy vẫn phải bấm nút thủ công (`cascadeScheduleForMachine`), chưa tự động chạy khi lưu kế hoạch.
- **Lỗi ESLint cũ** — vẫn còn tồn đọng chưa dọn (chi tiết ở mục 7.2).

---

## Phụ lục — Bản đồ file quan trọng

| Khu vực | File |
|---------|------|
| Entry FE | `src/main.tsx`, `src/App.tsx` |
| Routes ERP | `src/modules/erp/routes.ts` |
| HTTP client | `src/lib/backendApi.ts` (`requestBackend`) |
| API layer | `src/api/*.ts` (stockDocument, stockLedger, inventoryCount, valuation, reports, …) |
| RBAC | `src/lib/permissions.ts`, `src/services/permissionService.ts`, `src/contexts/AuthContext.tsx`, `src/hooks/usePermission.ts` |
| Export | `src/utils/exportToExcel.ts` |
| Edge Functions | `supabase/functions/erp-api/index.ts`, `supabase/functions/employee-login/index.ts` |
| Shared BE | `supabase/functions/_shared/supabaseKeys.ts`, `supabase/functions/erp-api/maintenance.ts` |
| Kế hoạch sản xuất | `src/modules/manufacturing/pages/ProductionPlan.tsx`, `src/api/productionPlan.ts`, `src/features/production-plan/*`, `src/components/ui/DateInput.tsx` |
| Migration mới nhất | `supabase/migrations/049_add_auto_progress_to_plans.sql` |
