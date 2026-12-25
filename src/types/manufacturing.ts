export interface ProductionPlanEntry {
  id: string;

  jobNo: string;
  project: string;
  machine: string;

  /** Công đoạn (operation) hiện tại của Job trên máy này. 1 = Op 1, 2 = Op 2... */
  operationNo?: number;

  drawingNo: string;
  description: string;

  startDate: string;
  finishDate: string;

  actualStart?: string;
  actualFinish?: string;

  qty: number;
  qtyCompleted: number;
  remaining: number;

  hours: number;
  totalHours: number;
  setupHours: number;

  shift: string;

  days: number;

  progress: number;

  /** Tự động tính tiến độ (qtyCompleted/progress) theo thời gian. */
  autoProgress?: boolean;

  /** Người dùng nhập tay Act. Start/Finish; không cho autoProgress/cascade ghi đè sau reload. */
  manualActualStart?: boolean;
  manualActualFinish?: boolean;

  /** Số ngày làm việc thực tế giữa Act. Start và Act. Finish. */
  actualWorkdays?: number;
  /** Giữ số Công ngày do người dùng nhập, không tự tính đè. */
  manualActualWorkdays?: boolean;

  /** Thứ tự thủ công trong nhóm máy (null/undefined = auto-sort theo Act. Start). */
  sortOrder?: number | null;

  /** Ngày bắt đầu Hold (yyyy-MM-dd). null/undefined = không đang Hold. */
  holdStartDate?: string | null;

  /** Mốc thời gian bắt đầu Hold (ISO datetime hoặc yyyy-MM-dd). Dùng để đếm giờ Hold chính xác. */
  holdStartAt?: string | null;

  /** Lý do Hold (lưu trong raw_data, GIỮ LẠI cả khi đã bỏ Hold để mở lại Edit vẫn thấy). */
  holdReason?: string | null;

  /** Loại Hold: priority (ưu tiên job khác) | maintenance (bảo trì/ngừng máy) | other (lý do khác). */
  holdType?: 'priority' | 'maintenance' | 'other' | null;

  status:
    | 'planned'
    | 'running'
    | 'completed'
    | 'delay';

  note?: string;
}

export interface ProgressUpdateEntry {
  id: string;
  orderNumber: string;
  productCode: string;
  productName: string;
  machine: string;
  operator: string;
  progressPercent: number;
  status: 'on_track' | 'delayed' | 'completed';
  updatedAt: string;
  comment?: string;
}