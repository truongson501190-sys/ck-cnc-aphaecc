// src/features/ocr/routing/productionMapper.ts
import { buildProductionReportDbPayload } from '@/lib/reportSyncMapping';

export interface OCRFieldsRaw {
  ngay?: string | null;
  ca?: string | null;
  may?: string | null;
  du_an?: string | null;
  so_luong?: number | string | null;
  vat_lieu?: string | null;
  so_ban_ve?: string | null;
  chi_tiet_so?: string | null;
  ten_chi_tiet?: string | null;
  ng_cong_so?: string | null;
  noi_dung_gia_cong?: string | null;
  nguoi_van_hanh?: string | null;
  nguoi_kiem_tra?: string | null;
  co_chu_ky_kiem_tra?: boolean | string | null;
  co_chu_ky_van_hanh?: boolean | string | null;
  thoi_gian_thay_phoi_ga_phoi?: number | string | null;
  thoi_gian_thuc_te_chay_may?: number | string | null;
  thoi_gian_chinh_may_offset?: number | string | null;
  thoi_gian_bat_dau_tong?: string | null;
  thoi_gian_ket_thuc_tong?: string | null;
  dung_cu_cat?: Array<Record<string, any>>;
  [key: string]: any;
}

export interface MapOptions {
  ocrJobId: string;
  imageUrl: string;
}

/** Chuẩn hóa ngày về YYYY-MM-DD */
function toIsoDate(value?: string | null): string | null {
  if (!value) return null;
  const s = String(value).trim();
  if (!s) return null;

  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
  if (m) {
    const y = Number(m[1]);
    let a = Number(m[2]);
    let b = Number(m[3]);
    let mo = a, d = b;
    if (a > 12 && b <= 12) { mo = b; d = a; }
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }

  m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    let d: number, mo: number;
    if (a > 12 && b <= 12) { d = a; mo = b; }
    else if (b > 12 && a <= 12) { d = b; mo = a; }
    else { d = a; mo = b; }
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${m[3]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }
  return null;
}

const getValue = (record: Record<string, any>, keys: string[], fallback?: any) => {
  for (const key of keys) {
    if (record?.[key] !== undefined && record?.[key] !== null && record?.[key] !== '') {
      return record[key];
    }
  }
  return fallback;
};

const getNumber = (value: unknown, fallback = 0): number => {
  if (value === '' || value === null || value === undefined) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const getString = (value: unknown): string => (
  value === null || value === undefined ? '' : String(value)
);

/** Chuẩn hóa ca: 'Đêm'/'dem'/'night' → 'dem', 'Ngày'/'ngay'/'day' → 'ngay' */
const normalizeCa = (value: unknown): string => {
  const raw = getString(value).trim();
  if (!raw) return '';
  const low = raw.toLowerCase();
  if (low.includes('đêm') || low.includes('dem') || low === 'night') return 'dem';
  if (low.includes('ngày') || low.includes('ngay') || low === 'day') return 'ngay';
  return raw;
};

/** Đọc thời lượng: 45', 1h00', 4h45', 4^h45', 4g45, 4:45, 30p, 0.5h, số phút */
const parseMinutes = (value: unknown): number | null => {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? Math.round(value) : null;
  }
  if (typeof value !== 'string') return null;

  let s = value.trim().toLowerCase();
  if (!s) return null;

  s = s.replace(/\^/g, '').replace(/[ʰʱ°²³]/g, 'h').replace(/：/g, ':');
  s = s.replace(/\[\?\]/g, '').trim();

  let m = /^(\d{1,2})\s*[hg:]\s*(\d{1,2})\s*['’`´"]*\s*(?:p|ph|phút|min|m|mins?)?$/.exec(s);
  if (m) {
    const total = Number(m[1]) * 60 + Number(m[2]);
    return total > 0 ? total : null;
  }

  m = /^(\d+(?:[.,]\d+)?)\s*(?:h|giờ|g)\s*['’`´"]*$/.exec(s);
  if (m) {
    const total = Math.round(Number(m[1].replace(',', '.')) * 60);
    return total > 0 ? total : null;
  }

  m = /^(\d+)\s*['’`´"]*\s*(?:p|ph|phút|min|m|mins?)?$/.exec(s);
  if (m) {
    const total = Number(m[1]);
    return total > 0 ? total : null;
  }
  return null;
};

/** Giờ HH:MM cộng thêm phút → HH:MM (wrap 24h) */
const addMinutes = (hhmm: string, minutes: number): string => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) {
    const total = Math.max(0, minutes);
    const hh = Math.floor(total / 60) % 24;
    const mm = Math.round(total % 60);
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }
  let total = parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + minutes;
  total = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  const hh = Math.floor(total / 60);
  const mm = total % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
};

/** Tính giờ giữa 2 mốc HH:MM — xử lý wrap qua nửa đêm (00:00 < 17:00 → +24h) */
const computeHoursFromClock = (start: string, end: string): number => {
  const m1 = /^(\d{1,2}):(\d{2})$/.exec(start);
  const m2 = /^(\d{1,2}):(\d{2})$/.exec(end);
  if (!m1 || !m2) return 0;
  const s = parseInt(m1[1], 10) * 60 + parseInt(m1[2], 10);
  const e = parseInt(m2[1], 10) * 60 + parseInt(m2[2], 10);
  const diff = e >= s ? e - s : (24 * 60 - s) + e;
  return Math.round((diff / 60) * 10000) / 10000;
};

/** Tìm giờ đầu tiên khác rỗng trong mảng tg_bat_dau / tg_ket_thuc của các dao */
const getFirstToolTime = (
  tools: Array<Record<string, any>>,
  field: 'tg_bat_dau' | 'tg_ket_thuc',
): string => {
  for (const t of tools) {
    const arr = t?.[field];
    if (Array.isArray(arr) && arr.length) {
      const v = arr[0];
      if (v) return String(v);
    }
  }
  return '';
};

/** Tìm giờ CUỐI CÙNG khác rỗng (quét ngược từ dao cuối) */
const getLastToolTime = (
  tools: Array<Record<string, any>>,
  field: 'tg_bat_dau' | 'tg_ket_thuc',
): string => {
  for (let i = tools.length - 1; i >= 0; i--) {
    const arr = tools[i]?.[field];
    if (Array.isArray(arr) && arr.length) {
      const v = arr[arr.length - 1];
      if (v) return String(v);
    }
  }
  return '';
};

const mapToolEntries = (fields: OCRFieldsRaw) => {
  const input = Array.isArray(fields.dung_cu_cat)
    ? fields.dung_cu_cat
    : Array.isArray(fields.toolEntries)
      ? fields.toolEntries
      : Array.isArray(fields.tool_entries)
        ? fields.tool_entries
        : [];

  let prevTen = '';
  let prevLoai = '';

  return input.map((tool: Record<string, any>) => {
    let ten = getString(getValue(tool, ['ten_dung_cu_cat', 'tenDao'])).trim();
    let loai = getString(getValue(tool, ['loai_dao', 'loai'])).trim();

    // Ditto mark resolution (fallback nếu backend chưa resolve)
    if (!ten || ten === '"' || ten === '”' || ten === "''") ten = prevTen;
    if (!loai || loai === '"' || loai === '”' || loai === "''") loai = prevLoai;

    if (ten) prevTen = ten;
    if (loai) prevLoai = loai;

    // ✅ Đọc nội dung công việc per-tool (backend trả ở đây)
    let ndv = getString(getValue(tool, ['noi_dung_cong_viec', 'noiDungCongViec'])).trim();
    ndv = ndv.replace(/^[-–—•]\s*/, '').trim(); // bỏ "- " đầu dòng

    return {
      tenDao: ten,
      slCap: getNumber(getValue(tool, ['sl_cap', 'slCap'])),
      slSuDung: getNumber(getValue(tool, ['sl_su_dung', 'slSuDung'])),
      hong: getNumber(getValue(tool, ['sl_hong', 'hong'])),
      donVi: getString(getValue(tool, ['don_vi', 'donVi'], 'cái')),
      slMe: getNumber(getValue(tool, ['sl_me', 'slMe'])),
      duongKinhD: getValue(tool, ['duong_kinh_d', 'duongKinhD'], ''),
      loai,
      tocDoQuay: getValue(tool, ['toc_do_quay', 'tocDoQuay'], ''),
      chieuSauCat: getValue(tool, ['chieu_sau_cat', 'chieuSauCat'], ''),
      buocTienDao: getValue(tool, ['buoc_tien_dao', 'buocTienDao'], ''),
      tgBatDau: '',
      tgKetThuc: '',
      noiDungCongViec: ndv,  // ✅ có giá trị
      donGia: getNumber(getValue(tool, ['donGia', 'don_gia'])),
      thanhTien: getNumber(getValue(tool, ['thanhTien', 'thanh_tien'])),
    };
  });
};

const formatDuration = (minutes: number): string => {
  const totalMinutes = Math.round(minutes);
  const hours = Math.floor(totalMinutes / 60) % 24;
  const rem = totalMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
};

/**
 * ✅ FIXED:
 * - kind='work': tạo 1 entry cho MỖI dao có đủ start + end (17:00–19:00, 19:30–00:00)
 *   → tổng 6h30' khớp "Tổng T.gian" trên phiếu.
 * - kind='setup': start = giờ bắt đầu dao đầu (17:00), end = start + setup minutes (17:45)
 */
const mapTimeEntries = (fields: OCRFieldsRaw, kind: 'setup' | 'work', preferToolTimes = false) => {
  const keys = kind === 'setup'
    ? ['setup_time_entries', 'setupTimeEntries']
    : ['work_time_entries', 'workTimeEntries'];
  const input = getValue(fields, keys);

  // Prefer per-tool intervals on initial OCR mapping so breaks are not counted as machining time.
  const tools = Array.isArray(fields.dung_cu_cat) ? fields.dung_cu_cat : [];
  const perTool: Array<{ start: string; end: string; hours: number }> = [];
  if (kind === 'work') {
    for (const tool of tools) {
      const start = Array.isArray(tool?.tg_bat_dau) && tool.tg_bat_dau[0] ? String(tool.tg_bat_dau[0]) : '';
      const end = Array.isArray(tool?.tg_ket_thuc) && tool.tg_ket_thuc[0] ? String(tool.tg_ket_thuc[0]) : '';
      if (start && end) {
        perTool.push({ start, end, hours: computeHoursFromClock(start, end) });
      }
    }
  }
  if (preferToolTimes && perTool.length > 0) return perTool;

  // Case A: đã có explicit entries
  if (Array.isArray(input) && input.length > 0) {
    const entries = input.map((entry: Record<string, any>) => ({
      start: getString(getValue(entry, ['start', 'thoiGianBatDau', 'thoi_gian_bat_dau'])),
      end: getString(getValue(entry, ['end', 'thoiGianKetThuc', 'thoi_gian_ket_thuc'])),
      hours: getNumber(getValue(entry, ['hours', 'soGio', 'so_gio'])),
    })).filter((e) => e.start || e.end || e.hours > 0);
    if (entries.length > 0) return entries;
  }

  const totalStart = getString(getValue(fields, ['thoi_gian_bat_dau_tong']));
  const totalEnd = getString(getValue(fields, ['thoi_gian_ket_thuc_tong']));
  const minuteKeys = kind === 'setup'
    ? ['thoi_gian_thay_phoi_ga_phoi', 'thoiGianThayPhoiGaPhoi']
    : ['thoi_gian_thuc_te_chay_may', 'thoiGianThucTeChayMay'];
  const minutes = parseMinutes(getValue(fields, minuteKeys)) ?? 0;

  // WORK: ưu tiên tạo entry per-tool
  if (kind === 'work') {
    if (perTool.length > 0) return perTool;

    // Fallback: 1 entry từ start dao đầu → end dao cuối CÓ GIÁ TRỊ
    const start = totalStart || getFirstToolTime(tools, 'tg_bat_dau');
    const end = totalEnd || getLastToolTime(tools, 'tg_ket_thuc');
    if (start && end) {
      return [{ start, end, hours: computeHoursFromClock(start, end) }];
    }
    // Fallback cuối: dùng minutes (M row)
    if (minutes > 0) {
      const s = start || '00:00';
      return [{ start: s, end: addMinutes(s, minutes), hours: minutes / 60 }];
    }
    return [];
  }

  // SETUP: start = giờ dao đầu, end = start + T (45')
  if (minutes > 0) {
    const start = totalStart || getFirstToolTime(tools, 'tg_bat_dau') || '00:00';
    return [{ start, end: addMinutes(start, minutes), hours: minutes / 60 }];
  }
  return [];
};

const getTotalHours = (entries: Array<{ hours: number }>) => (
  entries.reduce((sum, e) => sum + e.hours, 0)
);

const toProductionFormTimeEntries = (entries: Array<{ start: string; end: string; hours: number }>) => (
  entries.map((e) => ({
    thoiGianBatDau: e.start,
    thoiGianKetThuc: e.end,
    soGio: Number(e.hours.toFixed(4)),
  }))
);

/** ✅ Nội dung gia công: ưu tiên top-level, fallback join từ toolEntries */
const getMachiningDescription = (
  fields: OCRFieldsRaw,
  toolEntries: ReturnType<typeof mapToolEntries>,
): string => {
  const desc = getValue(fields, ['noi_dung_gia_cong', 'noiDungGiaCong']);
  if (desc) return getString(desc);

  // Fallback: join noiDungCongViec của các dao (đã strip "- ")
  return toolEntries
    .map((t) => (t.noiDungCongViec || '').trim())
    .filter(Boolean)
    .join('\n');
};

/** ✅ nguoiKiemTra: KHÔNG nhận boolean `true` từ co_chu_ky_kiem_tra */
const getNguoiKiemTra = (fields: OCRFieldsRaw): string => {
  const direct = getValue(fields, ['nguoi_kiem_tra', 'nguoiKiemTra']);
  if (direct) return getString(direct).trim();

  const fallback = fields.co_chu_ky_kiem_tra;
  if (typeof fallback === 'string') {
    const trimmed = fallback.trim();
    if (trimmed && trimmed.toLowerCase() !== 'true' && trimmed.toLowerCase() !== 'false') {
      return trimmed;
    }
  }
  return '';
};

export function mapOcrFieldsToProductionFormData(fields: OCRFieldsRaw) {
  const toolEntries = mapToolEntries(fields);
  const setupEntries = mapTimeEntries(fields, 'setup');
  const workEntries = mapTimeEntries(fields, 'work', true);
  const projectCode = getString(getValue(fields, ['du_an', 'duAn']));

  return {
    ngayThang: toIsoDate(getValue(fields, ['ngay', 'ngayThang'])) || '',
    ca: normalizeCa(getValue(fields, ['ca'])),  // ✅ 'Đêm' → 'dem'
    maySanXuat: getString(getValue(fields, ['may', 'maySanXuat'])),
    duAn: projectCode,
    tenDuAn: getString(getValue(fields, ['ten_du_an', 'khach_hang', 'tenDuAn'])),
    banVeSo: getString(getValue(fields, ['so_ban_ve', 'banVeSo'])),
    chiTietSo: getString(getValue(fields, ['chi_tiet_so', 'chiTietSo'])),
    tenChiTiet: getString(getValue(fields, ['ten_chi_tiet', 'tenChiTiet'])),
    noiDungGiaCong: getMachiningDescription(fields, toolEntries),
    soLuongHoanThanh: getNumber(getValue(fields, ['so_luong', 'soLuongHoanThanh'])),
    vatLieu: getString(getValue(fields, ['vat_lieu', 'vatLieu'])),
    nguyenCongSo: getString(getValue(fields, ['ng_cong_so', 'nguyenCongSo'])),
    toolEntries,
    setupTimeEntries: toProductionFormTimeEntries(setupEntries),
    workTimeEntries: toProductionFormTimeEntries(workEntries),
    gioGa: getTotalHours(setupEntries),
    gioChay: getTotalHours(workEntries),
    nguoiVanHanh: getString(getValue(fields, ['nguoi_van_hanh', 'nguoiVanHanh'])),
    nguoiKiemTra: getNguoiKiemTra(fields),
  };
}

export function mapOcrToProductionReport(fields: OCRFieldsRaw, options: MapOptions) {
  const formData = mapOcrFieldsToProductionFormData(fields);
  const setupEntries = mapTimeEntries(fields, 'setup');
  const workEntries = mapTimeEntries(fields, 'work');
  const setupTimeEntries = toProductionFormTimeEntries(setupEntries);
  const workTimeEntries = toProductionFormTimeEntries(workEntries);
  const gioGa = getTotalHours(setupEntries);
  const gioChay = getTotalHours(workEntries);

  const base = buildProductionReportDbPayload({
    id: crypto.randomUUID(),
    ...formData,
    khach_hang: getString(getValue(fields, ['ten_du_an', 'khach_hang', 'tenDuAn'])),
    noiDungGiaCong: getMachiningDescription(fields, formData.toolEntries),
    setupTimeEntries,
    workTimeEntries,
    gioGa,
    gioChay,
    status: 'pending',
  });

  return {
    ...base,
    setup_time_entries: setupEntries,
    work_time_entries: workEntries,
    setupTimeEntries,
    workTimeEntries,
    gioGa,
    gioChay,
    source: 'ocr',
    ocr_job_id: options.ocrJobId,
    image_url: options.imageUrl,
  };
}