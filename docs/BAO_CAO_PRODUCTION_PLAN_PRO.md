# Báo cáo tổng hợp module Production Plan Pro

> Phiên bản: 1.0 — Cập nhật: 2026-12-15
> Phạm vi: Module điều độ sản xuất xưởng GC (Kế hoạch sản xuất)
> Tài liệu dùng cho: Báo cáo quản lý / Bàn giao kỹ thuật / Định hướng phát triển

---

## 1. Tổng quan

### 1.1 Mục đích
Module **Production Plan Pro** là công cụ điều độ sản xuất cho xưởng gia công (GC). Cho phép lập kế hoạch theo **Job → Máy → Công đoạn (Op)**, theo dõi tiến độ thực tế, chuyển nguyên công giữa các máy, cảnh báo xung đột lịch và downtime, đồng thời hỗ trợ import/export Excel.

### 1.2 Phạm vi sử dụng
- Điều độ kế hoạch sản xuất xưởng GC theo từng máy (Máy Lớn / Máy Nhỏ / Máy Di Động / Máy Khác).
- Quản lý Job theo nhiều công đoạn (Op 1 → Op 2 → …) trên các máy khác nhau.
- Theo dõi tiến độ: kế hoạch (Start/Finish/Days), thực tế (Act. Start/Act. Finish), số lượng (Qty / Done / Remaining), thời gian (Setup, Time/pc, Total Time, Shift).
- Tự động gợi ý lịch và tính tiến độ theo thời gian.

### 1.3 Các nhóm chức năng chính

| Nhóm | Chức năng |
|---|---|
| **Quản lý kế hoạch** | Thêm / Sửa / Xóa Job, nhập Start–Finish, Shift, Qty, Time/pc, Setup. Days & Total Time tự suy dẫn. |
| **Thực tế** | Act. Start nhập tay (có gợi ý tự động), Act. Finish tự suy dẫn từ Act. Start + Days. |
| **Tiến độ** | Nhập tay qtyCompleted; có thể bật Auto Progress tính theo thời gian; % không vượt 99% cho đến khi đủ điều kiện. |
| **Chuyển máy GC** | Clone dòng chuyển nguyên công (tăng Op), cộng dồn qty vào Op kế tiếp, giữ bất biến qty Op cũ. |
| **Downtime** | Quản lý lịch dừng máy, cảnh báo khi kế hoạch trùng downtime. |
| **Sắp xếp & ẩn/hiện** | Auto-sort theo Act. Start; đẩy lên/xuống thủ công; ẩn Job hoàn thành quá 7 ngày. |
| **Import/Export** | Paste Excel (TSV), xuất CSV. |
| **Phân quyền** | Dùng quyền `ke_hoach_san_xuat` để cho phép chỉnh sửa/xóa. |

---

## 2. Kiến trúc & Luồng dữ liệu

### 2.1 Sơ đồ luồng dữ liệu

```
┌──────────────────┐     api/productionPlan.ts        ┌─────────────────┐
│  Supabase DB     │  ─────────────────────────────▶  │  state: plans   │  (dữ liệu thô từ DB)
│ production_plans │                                  └────────┬────────┘
│ machine_downtime │                                           │ useMemo
└──────────────────┘                                           ▼
                                                  ┌─────────────────────────┐
                                                  │  autoPlans              │
                                                  │  (applyAutoProgressToPlan)│  ← tiến độ ảo theo thời gian
                                                  └────────────┬────────────┘
                                                               │
                                                  ┌────────────▼────────────┐
                                                  │  categoryPlans          │  ← lọc theo tab nhóm máy
                                                  └────────────┬────────────┘
                                                               │
                                                  ┌────────────▼────────────┐
                                                  │  filteredPlans          │  ← search + project + machine
                                                  │                         │     + status + ẩn completed
                                                  └────────────┬────────────┘
                                                               │
                                                  ┌────────────▼────────────┐
                                                  │  groupedPlans           │  ← nhóm theo máy, sắp xếp
                                                  │  (compareByActualStart / │     (auto-sort hay sort_order)
                                                  │   sortOrder)            │
                                                  └────────────┬────────────┘
                                                               │
                                                  ┌────────────▼────────────┐
                                                  │  Render bảng (Table /   │
                                                  │  Machine View)          │
                                                  └─────────────────────────┘
```

### 2.2 Phân biệt `plans` và `autoPlans`

| Lớp | Nguồn | Mục đích | Ghi DB? |
|---|---|---|---|
| `plans` | `loadProductionPlans()` từ Supabase | Dữ liệu thô, nguồn gốc sự thật (SSOT của qtyCompleted, sortOrder…) | **Có** (khi `savePlans`) |
| `autoPlans` | `plans.map(applyAutoProgressToPlan)` | Bản đọc-only đã gắn tiến độ tự động theo thời gian | **Không** — giá trị ảo chỉ dùng để hiển thị |

### 2.3 Nguyên tắc không ghi đè DB bởi giá trị ảo
- `applyAutoProgressToPlan` **chỉ chạy trong `useMemo autoPlans`**, không bao giờ mutate `plans`.
- Khi lưu (`handleSaveSubmit`, `handleTransfer`), luôn tạo `entry` mới từ `formData` và chạy `normalizePlanQuantities` — **không** lấy `progress` ảo từ `autoPlans` xuống DB.
- → Tránh tình trạng dòng bị "kẹt" ở tiến độ ảo; guard `isTrulyCompleted` sau này vẫn tự sửa được.

---

## 3. Cơ sở dữ liệu & Migration

### 3.1 Bảng `production_plans` (migration 017)

| Cột | Kiểu | Ý nghĩa |
|---|---|---|
| `id` | TEXT PK | Khóa chính (local id dạng `plan_xxx`) |
| `plan_date` | DATE | Ngày bắt đầu kế hoạch (map từ `startDate`) |
| `machine` | TEXT | Tên máy gia công |
| `project` / `category` | TEXT | Dự án / nhóm phân loại |
| `part_no` / `part_name` | TEXT | Số bản vẽ / mô tả chi tiết |
| `shift_key` | TEXT | Ca làm việc (VD `10h/2shift`) |
| `setup_hours` | NUMERIC | Giờ setup |
| `planned_qty` / `actual_qty` | NUMERIC(18,4) | Số lượng kế hoạch / đã hoàn thành |
| `auto_progress` | BOOLEAN | Bật tự động tính tiến độ theo thời gian |
| `status` | TEXT | planned / running / completed / delay / hold |
| `raw_data` | JSONB | Toàn bộ entry dạng JSON (nguồn ưu tiên khi đọc) |
| `notes` | TEXT | Ghi chú |
| `operation_no` | INT | **Migration 050** — số thứ tự công đoạn (mặc định 1) |
| `sort_order` | INT | **Migration 051** — thứ tự thủ công trong nhóm máy (NULL = auto-sort) |

Bảng phụ `machine_downtime`: `id, machine, from_date, to_date, reason`.

### 3.2 Migration 050 — `operation_no`
```sql
ALTER TABLE public.production_plans
  ADD COLUMN IF NOT EXISTS operation_no INT DEFAULT 1;
```
- Ý nghĩa: số thứ tự nguyên công của Job trên máy (Op 1, Op 2…). Dùng để nhận diện chuỗi Job và chặn xóa Op giữa chuỗi.

### 3.3 Migration 051 — `sort_order`
```sql
ALTER TABLE public.production_plans
  ADD COLUMN IF NOT EXISTS sort_order INT;
COMMENT ON COLUMN public.production_plans.sort_order IS
  'Thứ tự thủ công trong nhóm máy (null = auto-sort theo Act. Start)';
```
- Ý nghĩa: thứ tự hiển thị thủ công trong nhóm máy. `NULL` → auto-sort theo Act. Start; giá trị `> 0` → tôn trọng thứ tự người dùng đã đẩy lên/xuống.

### 3.4 Cấu trúc `raw_data` và nguyên tắc đồng bộ
- `raw_data` lưu **toàn bộ** `entry` dưới dạng JSONB. Các cột thật (`plan_date`, `machine`, `planned_qty`, `operation_no`, `sort_order`…) là **bản sao trích xuất** để query/index.
- Khi đọc (`rowToPlan`): ưu tiên `raw_data`, fallback sang cột thật.
- Khi ghi (`planToDb`): ghi đồng thời cả `raw_data` (toàn entry) và các cột trích xuất.
- → Dữ liệu luôn nhất quán; mở rộng trường mới chỉ cần thêm vào `ProductionPlanEntry` mà không cần migration cột riêng (trừ khi cần query/index).

---

## 4. Quy tắc nghiệp vụ (Business Rules)

### 4.1 Kế hoạch (Start / Finish / Days / Shift)
- **Start, Finish**: nhập tay bởi người dùng (Finish là deadline dự án).
- **Total Time** = `Setup + Qty × Time/pc` (hàm `updateFormCalculations`).
- **Days** = `ceil(Total Time / giờ hiệu dụng của Shift)` — hàm `derivePlanDays`, **luôn suy dẫn** từ `totalHours + shift`, không dùng giá trị cũ trên DB.
- **Shift**: 6 lựa chọn, mỗi loại có `effectiveHours` riêng (VD `10h/2shift` = 18h/ngày).

### 4.2 Thực tế (Act. Start / Act. Finish)
- **Act. Start**: nhập tay; tự động gợi ý khi chọn máy ở dialog Add Job (xem 4.5).
- **Act. Finish**: trường **suy dẫn** tự động = `Act. Start + (Days − 1) ngày công` (hàm `addWorkingDaysFromStart`).
  - Ngày Act. Start luôn tính là ngày 1.
  - Bỏ Chủ nhật nếu `skipSunday = true`.
  - Có cờ `actualFinishManualRef`: chỉ giữ giá trị user gõ tay khi cờ này `true`; nếu user xoá trắng Act. Finish thì tính lại tự động.
- `updateFormCalculations` tự tính lại Act. Finish mỗi khi Act. Start / qty / hours / setupHours / shift đổi (khi chưa manual).

### 4.3 Tự động tính tiến độ (Auto Progress)
- **Công thức theo thời gian**: `progress = elapsedDays / totalDays`.
  - `totalDays`: số ngày công dự kiến (từ `calculateFinishDateForPlan`, tính cả downtime & bỏ CN).
  - `elapsedDays`: số ngày công từ `(actualStart || startDate)` đến hôm nay.
- **Chỉ đạt 100%** khi `elapsedDays >= totalDays` (hoặc `qtyCompleted >= qty`). Không dùng `finishDate` (nhập tay) làm mốc ép 100%.
- **Guard `isTrulyCompleted`**: chỉ coi là hoàn thành thật sự khi `status === 'completed'` **và** `actualFinish <= today`. Nếu Act. Finish ở tương lai hoặc trống → tính lại theo thời gian (không skip).
- Không áp dụng cho job `hold`, thiếu ngày bắt đầu, hoặc `qty <= 0`.

### 4.4 Chuyển Máy GC (Chuyển nguyên công – Clone Row cuốn chiếu)
**Bất biến:**
1. **Qty Op cũ không bao giờ giảm** — chuyển sang Op kế tiếp bằng cách tăng qty của Op N+1, không trừ qty Op N.
2. **"Đã chuyển"** = qty của Op kế tiếp cùng Job (`getNextOperation`).
3. **Nút chuyển disable** khi `qtyCompleted <= đã chuyển` (`getTransferQuantity`).

**Hành vi:**
- Nếu Op N+1 đã tồn tại: **cộng dồn** qty vào Op đó, tính lại `totalHours = setupHours + targetQty × hours`, `days`, `progress`; reset `status` về `planned/running` nếu qty tăng làm progress tụt < 100%.
- Nếu Op N+1 chưa có: tạo dòng mới clone từ Op N, `operationNo + 1`, `qty = quantity`, `hours = 0` (nhập sau), `startDate = finishDate = ngày mai`, `actualStart/Finish = ''`, `progress = 0`.
- **Chặn đổi máy khác** nếu Op N+1 đã tồn tại (dùng máy hiện tại của Op kế tiếp).

### 4.5 Gợi ý Act. Start khi tạo Job mới
- Hàm `suggestActualStartForMachine(machine)`:
  - Lấy ngày kết thúc (`actualFinish || finishDate`) của **Job cuối cùng** của máy + 1 ngày.
  - Bỏ Chủ nhật và các ngày bị downtime (`isMachineUnavailable`).
  - Nếu máy chưa có Job nào / thiếu mốc → lấy ngày làm việc hợp lệ đầu tiên `>= hôm nay` (`findFirstAvailableOnOrAfter`).
  - Không lùi về quá khứ: nếu ngày gợi ý < hôm nay → fallback về ngày hợp lệ `>= hôm nay`.
- Có cờ `actualStartAutoRef`: **chỉ áp dụng khi Add Job mới**; khi Edit Job đã có thì không đụng tới Act. Start.

### 4.6 Kiểm tra xung đột lịch & Downtime
- **Luật chồng lấn STRICT** (`rangesOverlap`):
  - Chạm ngày biên (`A.Finish === B.Start`) **được phép** (gối đầu hợp lệ).
  - **Ngoại lệ**: cả hai job cùng chiếm trọn 1 ngày và trùng đúng ngày đó → vẫn tính trùng.
- `getScheduleConflicts`: chỉ xét trùng trên khoảng **thực tế chạy** (`actualStart → actualFinish || hôm nay`); job chưa có `actualStart` không chiếm máy → bỏ qua; job `completed` cũng bỏ qua.
- `findDowntimeConflict`: cảnh báo khi khoảng kế hoạch trùng lịch dừng máy.
- **Chỉ kiểm tra khi `scheduleTouched`** (đổi machine/startDate/finishDate/actualStart/actualFinish); sửa qty/hours/note… thì bỏ qua check, lưu luôn.
- Thông báo dùng `machineLabel` (bỏ tiền tố "Máy ") để không lặp "Máy Máy…".

### 4.7 Sắp xếp thứ tự hiển thị
- **Auto-sort**: `compareByActualStart` — so sánh `actualStart || startDate || '9999-12-31'` tăng dần (string ISO `yyyy-MM-dd`); trùng thì so `actualFinish || finishDate`, rồi `jobNo`.
- **Thủ công**: khi **toàn bộ** dòng trong nhóm máy có `sortOrder > 0` → sort theo `sortOrder`.
- **Nhóm trộn** (vừa có `sortOrder > 0` vừa có `null/0`): **auto-sort toàn nhóm** theo Act. Start — **KHÔNG** đẩy dòng null xuống đáy (tránh dòng Act. Start sớm nhất bị nhảy xuống cuối).
- `applyMachineOrder`: khi bấm đẩy lên/xuống, gán `sortOrder = index + 1` (1-based) cho **tất cả** dòng trong nhóm → cả nhóm chuyển hẳn sang manual đồng bộ.
- **Nút "Xếp lại máy"** (`handleResetSortOrder`): set `sortOrder = null` cho toàn nhóm → quay về auto-sort.
- **Job mới / Op mới**: `assignSortOrderForNewEntries` — nếu nhóm đích đang manual (toàn bộ dòng cũ có `sortOrder > 0`) thì dòng mới được gán `sortOrder = max + 1`; nếu nhóm auto thì để `null`.

### 4.8 Ẩn/Hiện công đoạn đã hoàn thành
- Tự động ẩn job `completed` (hoặc `progress >= 100`) **quá 7 ngày** (`COMPLETED_HIDE_AFTER_DAYS`) kể từ `actualFinish || finishDate`.
- Không ẩn nếu thiếu cả hai ngày.
- Có checkbox **"Hiện job đã hoàn thành"** (lưu `localStorage` key `productionPlan.showCompleted`).
- **KPI / Tab đếm / Export Excel** vẫn lấy đủ số liệu từ `categoryPlans` (bị ảnh hưởng bởi tab nhưng không bị ảnh hưởng bởi "ẩn completed" — vì ẩn chỉ áp dụng ở `filteredPlans`).

### 4.9 Quy tắc khác
- **Chặn xóa Op giữa chuỗi**: không cho xóa Op nếu còn Op sau cùng Job (`handleDelete`).
- **Cascade xếp lịch cảnh báo**: `cascadeScheduleForMachine` xếp nối đuôi các job chưa hoàn thành trên máy; nếu `Finish (nhập tay) < Start mới` → chỉ **cảnh báo**, không tự sửa Finish.
- **Toast hiển thị lỗi thật**: `savePlans` bắt error từ Supabase và toast `error.message`.

---

## 5. Giao diện & Các chức năng phụ trợ

### 5.1 Bảng chính (Table View)
- **Ẩn/hiện cột**: lưu vào `localStorage` (`productionPlan.visibleColumns.v7`); có thể bật/tắt theo nhóm (Kế hoạch / Thực tế / Số lượng / Thời gian).
- **Dải timeline**: hiển thị thanh tiến độ theo ngày, tô màu theo trạng thái (planned/running/completed/delay/hold), đánh dấu Chủ nhật & downtime.
- **Chọn nhiều để xóa**: checkbox ở header + từng dòng; nút Delete hiện số lượng đã chọn.
- **Inline edit**: sửa Qty Comp. và Shift trực tiếp trên bảng (nếu có quyền).
- **Cột Action gọn**: 5 nút (↑ đẩy lên, ↓ đẩy xuống, ⇄ chuyển máy, Sửa, Xóa) kích thước `h-6 w-6`, icon `w-3 h-3`.

### 5.2 Machine View
- Xem theo từng máy, hiển thị công suất theo calendar (shift + bỏ CN).
- Nút **"Cascade"** (`cascadeScheduleForMachine`): xếp nối đuôi các job chưa hoàn thành.
- Cảnh báo bảo trì / downtime trên timeline.

### 5.3 Các Dialog
- **Add/Edit Job**: form đầy đủ các trường; tự suy dẫn Total Time, Days, Act. Finish.
- **Chuyển Máy GC**: hiển thị Op nguồn, Op đích, qty có thể chuyển, chọn máy cho Op mới.
- **Lịch ngừng máy**: thêm/sửa/xóa downtime cho từng máy.

### 5.4 Import Excel / Export CSV
- **Import**: paste text TSV (copy từ Excel) vào dialog; parse 10 cột (Job, Project, Machine, Drawing, Desc, Start, Finish, Qty, Time/pc, Shift).
- **Export CSV**: xuất 21 cột (gồm Op, Qty Complete, Total Time, Progress, Tự động…).

### 5.5 Phân quyền
- Sử dụng hook `usePermission` với key `ke_hoach_san_xuat`.
- Biến `canEditOrDelete = canEdit('ke_hoach_san_xuat')` kiểm soát tất cả thao tác thêm/sửa/xóa/đẩy/chuyển/cascade.

---

## 6. Danh sách file & Hàm quan trọng

### 6.1 File chính

| File | Vai trò |
|---|---|
| `src/modules/manufacturing/pages/ProductionPlan.tsx` | Component chính: state, form, bảng, dialog, tất cả handlers |
| `src/features/production-plan/domain/planConflict.ts` | Quy tắc nghiệp vụ thuần (sort, overlap, normalize qty, delay, downtime) |
| `src/features/production-plan/domain/machineCatalog.ts` | Danh mục máy, shift, category, normalize tên máy/shift |
| `src/features/production-plan/domain/types.ts` | `ExtendedPlanEntry`, `MachineDowntime`, `ScheduleConflict` |
| `src/features/production-plan/hooks/useMachineCatalog.ts` | Fetch danh mục máy từ DB, đồng bộ Map tra cứu |
| `src/features/production-plan/utils/excelParser.ts` | Parse số & ngày từ Excel |
| `src/api/productionPlan.ts` | `loadProductionPlans`, `saveProductionPlans`, `loadMachineDowntime`, `saveMachineDowntimeRows` |
| `src/types/manufacturing.ts` | Interface `ProductionPlanEntry` (định nghĩa toàn bộ trường) |
| `supabase/migrations/017_production_plans.sql` | Tạo bảng `production_plans` & `machine_downtime` |
| `supabase/migrations/050_add_operation_no_to_plans.sql` | Thêm cột `operation_no` |
| `supabase/migrations/051_add_sort_order_to_plans.sql` | Thêm cột `sort_order` |

### 6.2 Hàm cốt lõi

| Hàm | Vị trí | Mô tả |
|---|---|---|
| `derivePlanDays` | ProductionPlan.tsx | `ceil(totalHours / effectiveHoursPerDay)` |
| `addWorkingDaysFromStart` | ProductionPlan.tsx | Act. Finish = Start + (Days−1) ngày công (bỏ CN) |
| `calculateFinishDateForPlan` | ProductionPlan.tsx | Tính Finish theo calendar máy (shift + downtime) |
| `applyAutoProgressToPlan` | ProductionPlan.tsx | Tính tiến độ theo thời gian (elapsedDays/totalDays) |
| `compareByActualStart` | ProductionPlan.tsx | So sánh auto-sort theo Act. Start |
| `suggestActualStartForMachine` | ProductionPlan.tsx | Gợi ý Act. Start = job cuối máy + 1 ngày |
| `rangesOverlap` | planConflict.ts | Kiểm tra chồng lấn (cho phép chạm biên) |
| `getScheduleConflicts` | planConflict.ts | Tìm xung đột lịch thực tế trên cùng máy |
| `normalizePlanQuantities` | planConflict.ts | Chuẩn hóa qty/qtyCompleted/progress (SSOT) |
| `isPlanDelayed` | planConflict.ts | Job trễ nếu `today > finishDate` và chưa xong |
| `findDowntimeConflict` / `isMachineUnavailable` | planConflict.ts | Kiểm tra downtime |
| `groupedPlans` (useMemo) | ProductionPlan.tsx | Nhóm theo máy + sort (auto/manual/trộn→auto) |
| `handleTransfer` | ProductionPlan.tsx | Chuyển nguyên công (clone Op, cộng dồn qty) |
| `applyMachineOrder` | ProductionPlan.tsx | Gán sortOrder 1..N cho cả nhóm khi đẩy lên/xuống |
| `assignSortOrderForNewEntries` | ProductionPlan.tsx | Gán sortOrder cho dòng mới nếu nhóm đang manual |
| `handleResetSortOrder` | ProductionPlan.tsx | Reset sortOrder = null (quay auto-sort) |
| `cascadeScheduleForMachine` | ProductionPlan.tsx | Xếp nối đuôi job trên máy |
| `handleSaveSubmit` | ProductionPlan.tsx | Lưu thêm/sửa Job (có check trùng lịch) |
| `handleDelete` | ProductionPlan.tsx | Xóa Job (chặn xóa Op giữa chuỗi) |
| `exportToExcelCSV` | ProductionPlan.tsx | Xuất CSV |
| `getEffectiveHoursPerDay` | machineCatalog.ts | Giờ hiệu dụng theo shift |
| `normalizeMachineName` | machineCatalog.ts | Chuẩn hóa tên máy (exact + fuzzy) |

---

## 7. Hạn chế hiện tại & Hướng phát triển

### 7.1 Hạn chế đã biết
1. **Concurrency full-state save**: `saveProductionPlans` đọc toàn bộ `id` hiện có rồi `upsert` + `delete` theo diff. Nếu 2 user lưu đồng thời → có thể mất thay đổi của người kia. Nên chuyển sang upsert từng dòng + xóa theo id cụ thể, hoặc thêm `updated_at` optimistic lock.
2. **Render bảng lớn**: `groupedPlans` + timeline hiện render toàn bộ dòng; khi dữ liệu nhiều nghìn dòng có thể chậm. Cân nhắc ảo hóa (react-window) hoặc phân trang theo máy.
3. **`actual_finish_manual` không persist**: cờ `actualFinishManualRef` chỉ tồn tại trong session. Nếu user gõ tay Act. Finish rồi reload trang → giá trị vẫn được giữ (vì lưu vào DB), nhưng logic "không ghi đè" dựa vào việc giá trị khác auto. Nếu muốn nhớ vĩnh viễn "user đã chỉnh tay", cần thêm cột `actual_finish_manual BOOLEAN`.
4. **`sort_order` 1-based nhưng DB cũ có thể có `0`**: đã xử lý ở code (chỉ coi `> 0` là manual), nhưng dữ liệu cũ nên chạy `UPDATE production_plans SET sort_order = NULL WHERE sort_order IS NOT NULL` để dọn.
5. **Auto Progress không ghi DB**: đúng theo thiết kế, nhưng nếu cần xem lịch sử tiến độ theo ngày thì cần bảng `progress_log` riêng.
6. **Service Worker cache (PWA)**: `vite-plugin-pwa` với `registerType: 'autoUpdate'` có thể phục vụ bundle cũ; cần hard reload / unregister SW khi cập nhật code.

### 7.2 Hướng phát triển đề xuất
- **Optimistic concurrency**: thêm cột `updated_at` và check trong `upsert`.
- **Bảng `progress_log`**: ghi nhận tiến độ theo ngày để vẽ biểu đồ và truy vết.
- **Cột `actual_finish_manual`**: persist cờ user chỉnh tay Act. Finish.
- **Virtualization bảng**: tối ưu render cho dataset lớn.
- **Báo cáo / Dashboard**: thống kê năng suất máy, hiệu suất ca, tỷ lệ hoàn thành đúng hạn.
- **Export Excel đầy đủ**: thay CSV bằng `xlsx` để có định dạng và nhiều sheet.
- **Multi-user realtime**: dùng Supabase Realtime để đồng bộ thay đổi giữa các phiên.

---

*Kết thúc báo cáo.*
