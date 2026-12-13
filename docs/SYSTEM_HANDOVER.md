# Báo cáo Kiến trúc Hệ thống & Bàn giao

**Ngày rà soát:** 11-12-2026

**Phạm vi:** mã nguồn, migration, cấu hình và kiểm thử có trong workspace. Không truy vấn hoặc thay đổi Supabase production trong lần rà soát này.

## 1. TỔNG QUAN KIẾN TRÚC

### 1.1. Tech stack

| Lớp | Công nghệ / vai trò |
|---|---|
| Web client | React 19, TypeScript 5, Vite 8, React Router 7, Tailwind CSS 3, shadcn/Radix UI |
| Client state / API | TanStack React Query 5; Supabase JS 2; một số service vẫn dùng `localStorage` / `sessionStorage` |
| ERP API | Supabase Edge Functions chạy Deno; PostgREST và PostgreSQL RPC |
| Database nghiệp vụ | Supabase PostgreSQL |
| Excel | `xlsx`; parse/preview ở browser và export theo batch |
| PWA | `vite-plugin-pwa`, tự cập nhật service worker |
| AI tùy chọn | FastAPI/Python 3.11; SQLite cho dữ liệu AI cục bộ và ChromaDB cho vector search; triển khai tách biệt khỏi luồng giao dịch kho |
| Hosting theo tài liệu triển khai | Frontend trên Vercel; database và Edge Functions trên Supabase |

Các điểm khởi đầu quan trọng: [src/main.tsx](../src/main.tsx), [src/App.tsx](../src/App.tsx), [vite.config.ts](../vite.config.ts), [supabase/config.toml](../supabase/config.toml).

### 1.2. Sơ đồ luồng dữ liệu

```mermaid
flowchart LR
  User[Người dùng] --> Web[React SPA / Vite]
  Web -->|Đăng nhập| Login[Edge Function employee-login]
  Login -->|Đối chiếu employees, tạo/đăng nhập Supabase Auth| Auth[Supabase Auth]
  Web -->|Bearer session + apikey| API[Edge Function erp-api]
  API -->|Xác minh JWT, nhân viên active, quyền module| RBAC[(employees / user_permissions)]
  API -->|Service role, PostgREST và RPC| DB[(Supabase PostgreSQL)]
  DB --> Ledger[(stock_ledger)]
  Ledger --> Views[Views / RPC báo cáo]
  Web -. Một số service truy cập trực tiếp bằng public key và chịu RLS .-> DB
  Web -. Cache / tương thích / fallback .-> BrowserStore[localStorage / sessionStorage]
  Web -->|Excel: parse/preview/import/export| Web
  Web -. Tích hợp AI tùy chọn, triển khai riêng .-> AI[FastAPI / SQLite / ChromaDB]
```

### 1.3. Luồng nghiệp vụ chính

1. Web gửi MSNV và mật khẩu đến `employee-login`. Function xác thực nhân viên, tạo hoặc tái sử dụng danh tính Supabase Auth nội bộ và trả session.
2. Các request bảo vệ gửi access token tới `erp-api`. Function xác minh session, tra nhân viên đang hoạt động và kiểm tra quyền module trước khi gọi PostgreSQL bằng service-role key.
3. Luồng kho tạo chứng từ qua RPC `create_stock_document`; thao tác ghi sổ gọi RPC ghi ledger cho từng dòng, sau đó cập nhật trạng thái workflow.
4. Báo cáo đọc từ ledger, view hoặc RPC. Một số màn hình/service vẫn truy cập Supabase trực tiếp và phụ thuộc RLS.

## 2. DATABASE SCHEMA & LOGIC

### 2.1. Bảng nghiệp vụ chính

Migration trong [supabase/migrations/](../supabase/migrations/) tạo và tiến hóa các nhóm dữ liệu sau:

- **Kho và sổ cái:** `stock_ledger`, `stock_documents`, `stock_document_lines`.
- **Kiểm kê:** `inventory_count_sessions`, `inventory_count_lines`.
- **Danh mục:** `warehouses`, `tools`, `categories`, `machines`, `projects`, `customers`, `suppliers`.
- **Nhân viên và quyền:** `employees`, `users`, `user_records`, `user_permissions`, `roles_permissions`.
- **Sản xuất và báo cáo:** `production_reports`, `production_plans`, `machine_downtime`, `progress_tracking`, `reports`, `maintenance_reports`, `qc_reports`.
- **Bảo trì dụng cụ / audit / cấu hình:** `tool_returns`, `tool_return_items`, `audit_logs`, `system_settings`.

`stock_ledger` lưu biến động số lượng có dấu; tổng tồn được suy ra từ tổng `qty_delta` theo kho và sản phẩm. `stock_documents` là header workflow, `stock_document_lines` là chi tiết. Migration 001 khởi tạo ID chứng từ dạng UUID; migration 011 chuyển `stock_documents.id` và khóa ngoại dòng sang `TEXT` để hỗ trợ ID chuỗi. Các cột machine/project trong dòng chứng từ vẫn có kiểu UUID.

### 2.2. Views và RPC tiêu biểu

- **Tồn kho / cảnh báo:** `v_stock_on_hand`, `v_stock_on_hand_product`, `v_low_stock_alert`.
- **Định giá:** `v_stock_valuation`, `get_stock_valuation_at`, `get_valuation_history`.
- **Sử dụng dụng cụ:** `v_tool_consumption_by_machine`, `v_tool_consumption_by_project`.
- **Ghi sổ:** `post_stock_movement`, `post_warehouse_movement`, `post_warehouse_movement_weighted_average`, `get_on_hand`.
- **Chứng từ:** `create_stock_document`, `update_stock_document`, `update_stock_document_workflow`, `delete_stock_document`, `cancel_stock_document`.
- **Kiểm kê / báo cáo:** `post_inventory_count`, `get_inventory_report`.
- **Trả dụng cụ:** `record_tool_return`.

Chi tiết nguồn: [001_stock_ledger_erp.sql](../supabase/migrations/001_stock_ledger_erp.sql), [016_valuation_views.sql](../supabase/migrations/016_valuation_views.sql), [033_secure_stock_documents.sql](../supabase/migrations/033_secure_stock_documents.sql), [042_inventory_report_rpc.sql](../supabase/migrations/042_inventory_report_rpc.sql).

### 2.3. Trigger chính

- `prevent_negative_stock_ledger_entry`: chặn số dư âm khi ghi các loại xuất, chuyển xuất và điều chỉnh âm; dùng transaction advisory lock theo kho/sản phẩm.
- `capture_stock_ledger_actor_and_device`: lưu nhân viên thực hiện và metadata user-agent/origin trên ledger.
- `audit_trigger_fn` và các trigger `audit_*`: ghi thao tác insert/update/delete, dữ liệu cũ/mới và trường thay đổi cho các bảng nghiệp vụ được chỉ định.
- `sync_master_data_compatibility`: đồng bộ một số cột camelCase/snake_case trên machines, categories, projects và warehouses.
- `restrict_delete_to_employee_1118`: bảo vệ tài khoản admin đặc biệt và giới hạn xóa ở tầng database.

## 3. BACKEND

### 3.1. Supabase Edge Functions

- **`employee-login`** — bootstrap đăng nhập MSNV; cấu hình `verify_jwt = false` vì đây là điểm vào trước khi có session. Kiểm tra nhân viên active, xác minh mật khẩu, hỗ trợ hash bcrypt và nâng cấp giá trị legacy sau đăng nhập thành công.
- **`erp-api`** — cấu hình `verify_jwt = true`; xác minh access token và liên kết `app_metadata.msnv` với nhân viên active. Cung cấp API cho auth/me, quyền, nhân viên, chứng từ kho, ghi sổ, kiểm kê, cài đặt và các báo cáo được triển khai.
- **`_shared/supabaseKeys.ts`** — đọc cấu hình key từ environment, dùng `ERP_SERVICE_ROLE_KEY` cho truy cập server-side và `SUPABASE_PUBLISHABLE_KEYS` (hoặc fallback `SUPABASE_ANON_KEY`) cho public client.
- **`erp-api/maintenance.ts`** — hỗ trợ maintenance mode cho các thao tác ghi kho.

### 3.2. Secrets và cấu hình

Tên biến được đọc trong code/tài liệu; **không ghi giá trị secret vào tài liệu này**:

- Supabase tự cung cấp `SUPABASE_URL`.
- `ERP_SERVICE_ROLE_KEY`: chỉ Edge Function sử dụng; không đưa vào frontend.
- `SUPABASE_PUBLISHABLE_KEYS` hoặc legacy `SUPABASE_ANON_KEY`: public/anon key; frontend nhận cấu hình public qua `VITE_SUPABASE_URL` và `VITE_SUPABASE_ANON_KEY` (Vite cũng hỗ trợ một số tên tương thích cũ).
- `EMPLOYEE_AUTH_SECRET`: HMAC bí mật dùng tạo internal password; tài liệu deploy yêu cầu tối thiểu 32 ký tự và giữ ổn định.
- `ALLOWED_ORIGINS`: danh sách origin CORS.
- `MAINTENANCE_MODE`: bật/tắt chặn các thao tác ghi liên quan kho.

Không chia sẻ service-role key hoặc `EMPLOYEE_AUTH_SECRET` với browser, Vercel client variables hay source control. Hướng dẫn triển khai nằm tại [supabase/DEPLOY.md](../supabase/DEPLOY.md).

### 3.3. Cơ chế bảo mật

- JWT kiểm tra ở Supabase gateway và tiếp tục được xác minh trong `erp-api`; employee phải tồn tại, đang active và khớp danh tính Auth.
- Edge Function kiểm tra quyền theo `user_permissions` và module, ví dụ `nhap_kho`, `xuat_kho`, `chuyen_kho`; các hành động dùng cờ `can_view`, `can_add`, `can_edit`, `can_delete`, `can_approve`, `can_export`.
- `erp-api` gọi PostgREST/RPC bằng service role; vì vậy authorization ở API là lớp kiểm soát quan trọng, ngoài RLS và grant trong database.
- `stock_ledger` và chứng từ có migration thu hồi quyền ghi trực tiếp của `anon`/`authenticated`; luồng ghi hợp lệ đi qua RPC/Edge Function.
- CORS chỉ giới hạn browser origins, không thay thế xác thực hay phân quyền.

Backend AI là dịch vụ tùy chọn, tách khỏi API nghiệp vụ kho chính; triển khai và datastore của nó phải được quản lý độc lập.

## 4. FRONTEND & TÍNH NĂNG

### 4.1. Modules

Route và navigation tập trung ở [src/modules/erp/routes.ts](../src/modules/erp/routes.ts), route component ở [src/App.tsx](../src/App.tsx):

- **Kho/WMS:** nhập kho, xuất kho, chuyển kho, xuất vật tư tiêu hao, kiểm kê, tồn kho, thẻ kho, định giá tồn, lịch sử giao dịch.
- **Sản xuất:** kế hoạch sản xuất, nhật ký gia công, QC, bảo trì, theo dõi tiến độ.
- **Báo cáo:** dashboard, kho/tồn kho, định giá, gia công/dao cụ/chi phí, QC, bảo trì, hiệu suất máy, danh sách chờ duyệt.
- **Danh mục:** chủng loại, kho, máy móc, dự án.
- **Hệ thống/tài khoản:** người dùng, vai trò, audit log, backup/restore, cài đặt, hồ sơ và đổi mật khẩu.

### 4.2. Server-side pagination và lọc

- `NhapKho.tsx`, `XuatKho.tsx`, `ChuyenKho.tsx` gọi `listDocumentsPage` với mặc định 20 bản ghi/trang.
- Search và khoảng ngày được gửi xuống `erp-api`; function chuyển chúng thành điều kiện PostgREST, trả dữ liệu trang cùng tổng số dòng. Search giới hạn 100 ký tự và date filter yêu cầu `YYYY-MM-DD`.
- Lịch sử giao dịch cũng có API phân trang riêng. Báo cáo tồn kho dùng RPC `get_inventory_report` cho lọc, sắp xếp và phân trang.
- Export Excel tải dữ liệu theo batch (mặc định 1.000 dòng), có callback tiến độ; chức năng này nằm trong [src/utils/exportToExcel.ts](../src/utils/exportToExcel.ts).

### 4.3. Import/Export Excel

`ExcelImportDialog` dùng chung cho IN/OUT/TRANSFER: đọc file, chuẩn hóa header tiếng Việt, kiểm tra dữ liệu, hiển thị preview và tải mẫu. Callback của từng trang vẫn chịu trách nhiệm nhóm dòng và tạo chứng từ. Export sử dụng `xlsx` và fetch theo các batch API có filter.

### 4.4. Phân quyền và phiên

- [src/contexts/AuthContext.tsx](../src/contexts/AuthContext.tsx) quản lý đăng nhập, session Supabase Auth, thông tin nhân viên và quyền.
- [src/shared/layout/ProtectedRoute.tsx](../src/shared/layout/ProtectedRoute.tsx) chặn route theo đăng nhập, role và quyền xem module; quyền thao tác cũng được kiểm tra trong Edge Function.
- UI và một số service cũ còn dùng `localStorage`/`sessionStorage` cho session/fallback; không phải mọi module đã chuyển sang một lớp repository thống nhất.

## 5. TÍNH TOÀN VẸN DỮ LIỆU & AUDIT

- **Ledger là nguồn sự thật tồn kho:** không cập nhật tồn bằng cách sửa số dư tổng; mỗi phát sinh được ghi thành dòng delta.
- **Idempotency:** `stock_ledger.idempotency_key` có unique constraint; RPC kiểm tra lặp trước khi ghi để giảm duplicate khi retry.
- **Không cho âm kho:** trigger khóa theo kho/sản phẩm và so sánh tồn hiện tại với biến động âm; luồng xuất/chuyển dùng weighted-average RPC với khóa giao dịch khi xác định giá vốn.
- **Kiểm kê:** chênh lệch kiểm kê được ghi bằng movement `ADJUSTMENT`; RPC khóa session và hoàn tất trạng thái session.
- **Hủy chứng từ đã ghi sổ:** `cancel_stock_document` khóa chứng từ, yêu cầu lý do, tạo các dòng ledger đảo dấu thay vì xóa ledger, rồi đánh dấu `cancelled` kèm thời gian/lý do. Hủy có thể bị từ chối nếu bút toán đảo làm tồn kho âm.
- **Audit:** `audit_logs` lưu action, actor, bảng, record ID, old/new data và changed fields; ledger có thêm user/device metadata. Migration 039 đặt giới hạn xóa cho admin đặc biệt MSNV 1118.
- **Cảnh báo vận hành:** `postDocument` hiện gọi API ghi sổ tuần tự theo từng dòng rồi mới cập nhật workflow. Nếu dòng sau hoặc bước cập nhật trạng thái lỗi, các dòng đã ghi trước đó không tự rollback; UI báo cần xử lý thủ công. Đây là giới hạn atomicity cần ưu tiên khắc phục.

## 6. TRẠNG THÁI HIỆN TẠI

### 6.1. Migration

- Workspace có migration SQL liên tục từ **001 đến 044**; migration 044 thay signature RPC hủy từ UUID sang TEXT để tương thích `stock_documents.id` dạng TEXT.
- `supabase/config.toml` trỏ cấu hình tới project Supabase và đặt `employee-login` không yêu cầu JWT ở gateway, `erp-api` yêu cầu JWT.
- **Chưa xác minh migration nào đã được áp dụng trên production.** Cấu hình/migration trong repository chỉ xác nhận trạng thái source; cần đối chiếu `supabase migration list --linked` hoặc migration history trong Dashboard trước khi chạy `db push`.

### 6.2. Kiểm thử và build tại workspace

| Kiểm tra | Kết quả |
|---|---|
| `pnpm test:stock:mock` | Đạt: 14/14 |
| `pnpm exec tsc --noEmit` | Đạt |
| `backend_ai` tests (`pytest`) | Đạt: 58 test, 9 warning phụ thuộc/deprecation |
| `pnpm run build` | Chưa đạt: Vite transform khoảng 3.037 module và tạo PWA artifacts, sau đó Windows trả `EPERM` khi dọn `dist/assets`; chưa xác nhận đây là lỗi source hay quyền/handle trên thư mục output |
| ESLint ba trang kho | Không đạt: 20 lỗi và 3 cảnh báo còn trong các trang; package hiện không khai báo script `lint` |
| Edge Function/SQL trên production | Chưa kiểm thử trực tiếp; Deno CLI không có trong môi trường và không kết nối database production trong lần rà soát này |

## 7. ĐIỂM CẦN CẢI THIỆN (TECH DEBT / KNOWN ISSUES)

### Ưu tiên cao

1. **Atomic posting cho chứng từ nhiều dòng:** gộp ghi mọi ledger line và cập nhật workflow vào một RPC/transaction duy nhất. Hiện tại có thể để lại ledger một phần khi dòng sau lỗi; xử lý tay dễ gây sai lệch.
2. **Audit Log có dấu hiệu không đọc được bằng client hiện tại:** migration 014 bật RLS và revoke quyền `anon`/`authenticated` trên `audit_logs`, trong khi [AuditLog.tsx](../src/modules/system/pages/AuditLog.tsx) query trực tiếp bằng client browser. Không tìm thấy migration sau đó cấp lại quyền; cần xác minh quyền production và chuyển đọc qua API/RPC chỉ dành cho admin.
3. **ID hủy chứng từ chưa đồng nhất:** database/RPC hỗ trợ `TEXT`, nhưng route `/api/cancel-document` vẫn validate `documentId` như UUID. ID tùy chỉnh không phải UUID sẽ không hủy được qua API.
4. **Đối chiếu migration trước khi deploy:** migration 042 `DROP FUNCTION get_inventory_report` có signature khác signature được tạo ngay sau đó. Nếu database có overload cũ, nó có thể còn tồn tại và làm PostgREST phân giải RPC không rõ ràng; kiểm tra `pg_proc`/schema cache trên database đích.
5. **Xác nhận trạng thái production:** kiểm tra migration history, function versions, secrets đã cấu hình và schema thực tế trước khi khẳng định hệ thống đang chạy đúng theo source hiện tại.

### Ưu tiên trung bình

6. **Chuẩn hóa schema master data:** migration 022–023 duy trì cặp cột camelCase/snake_case và trigger đồng bộ. Đây là lớp tương thích phức tạp; cần chọn một convention, backfill, rồi loại bỏ cột/trigger dư sau khi xác nhận các client cũ.
7. **Rà soát quyền và RLS end-to-end:** migration sớm có một số policy rộng; các migration sau harden từng bảng. Cần audit trạng thái hiệu lực trong `pg_policies`/grants production, đặc biệt vì Edge API dùng service role. `roles_permissions` tồn tại trong schema nhưng code đọc quyền chủ yếu từ `user_permissions`; cần xác định bảng nào là nguồn chuẩn. Ngoài ra, `erp-api` cho phép `can_view` nếu bất kỳ cờ quyền nào của module là true, trong khi frontend kiểm tra cờ view riêng; cần xác nhận đây là chủ đích và đồng bộ hai lớp.
8. **Giảm hardcode định danh admin:** MSNV `1118` xuất hiện trong route/API/database delete guard. Chuyển sang role/claim quản trị được cấu hình tập trung, giữ riêng quy tắc bảo vệ tài khoản nếu còn yêu cầu.
9. **Chuẩn hóa xác thực và storage:** login còn nhánh xác minh plaintext legacy trước khi nâng cấp bcrypt; một số module còn fallback/local storage. Hoàn tất migration mật khẩu và thống nhất repository/source-of-truth.
10. **Cập nhật lỗi backend an toàn:** Edge Function log body lỗi PostgREST và có nhánh trả nguyên văn lỗi về frontend cho admin để debug. Nên chuyển sang mã lỗi/thông báo đã ánh xạ, tránh lộ chi tiết schema/SQL trong vận hành thường ngày.
11. **Đồng bộ tài liệu:** `docs/DATABASE_ARCHITECTURE.md` và `docs/ARCHITECTURE.md` có mô tả cũ về số migration/phiên bản stack. Dùng migration và `package.json` làm nguồn chuẩn, cập nhật tài liệu sau mỗi đợt schema change.
12. **Củng cố CI:** bổ sung lint script và sửa các diagnostics hiện hữu; kiểm thử tích hợp cho Edge Function/RPC/migration trên PostgreSQL test database; xử lý lỗi quyền thư mục `dist` và cảnh báo cấu hình Vite đồng thời đặt cả esbuild/oxc options.

