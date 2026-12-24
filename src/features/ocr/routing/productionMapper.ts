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

// ============================================================
// DATE / VALUE HELPERS
// ============================================================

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

// ============================================================
// CA + TIME HELPERS
// ============================================================

/** 'Đêm'/'dem'/'night' → 'dem', 'Ngày'/'ngay'/'day' → 'ngay' */
const normalizeCa = (value: unknown): 'ngay' | 'dem' | '' => {
  const raw = getString(value).trim().toLowerCase();
  if (!raw) return '';
  if (raw.includes('đêm') || raw.includes('dem') || raw === 'night') return 'dem';
  if (raw.includes('ngày') || raw.includes('ngay') || raw === 'day') return 'ngay';
  return '';
};

/** Parse "45'", "1h00", "4h45", "30p", "0.5h" → phút */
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

/** HH:MM → phút từ 00:00 */
const toMin = (hhmm: string): number => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) return 0;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
};

/** phút → HH:MM (wrap 24h) */
const fromMin = (minutes: number): string => {
  const n = ((minutes % (24 * 60)) + 24 * 60) % (24 * 60);
  const hh = Math.floor(n / 60);
  const mm = Math.round(n % 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
};

// ============================================================
// BREAK WINDOWS (nghỉ ăn cơm)
// ============================================================

interface BreakWindow { start: number; end: number; }

const LUNCH_BREAKS: Record<'ngay' | 'dem' | '', BreakWindow[]> = {
  ngay: [
    { start: 11 * 60 + 30, end: 12 * 60 },      // 11:30 – 12:00
  ],
  dem: [
    { start: 19 * 60, end: 19 * 60 + 30 },      // 19:00 – 19:30
  ],
  '': [],
};

/**
 * Phân bổ `workMinutes` phút work từ thời điểm `startHHMM`,
 * bỏ qua các window nghỉ ăn cơm (tách block tại biên nghỉ).
 *
 * VD: allocateWork('10:00', 360, 'ngay')
 *   → block 10:00–11:30 (1.5h) + block 12:00–16:30 (4.5h)
 */
function allocateWork(
  startHHMM: string,
  workMinutes: number,
  ca: 'ngay' | 'dem' | '',
): { blocks: Array<{ start: string; end: string; hours: number }>; endHHMM: string } {
  if (workMinutes <= 0) {
    return { blocks: [], endHHMM: startHHMM };
  }

  const breaks = LUNCH_BREAKS[ca];
  let cursor = toMin(startHHMM);
  let remaining = Math.round(workMinutes);
  const blocks: Array<{ start: string; end: string; hours: number }> = [];

  let safety = 30; // tránh loop vô hạn
  while (remaining > 0 && safety-- > 0) {
    // Đang trong break → nhảy ra khỏi break
    const inside = breaks.find(b => cursor >= b.start && cursor < b.end);
    if (inside) {
      cursor = inside.end;
      continue;
    }

    // Break tiếp theo sau cursor
    const nextBreak = breaks
      .filter(b => b.start > cursor)
      .sort((a, b) => a.start - b.start)[0];

    let canRun = remaining;
    if (nextBreak) {
      const distance = nextBreak.start - cursor;
      if (distance > 0 && canRun > distance) {
        canRun = distance;
      }
    }

    if (canRun <= 0) {
      cursor += 1;
      continue;
    }

    blocks.push({
      start: fromMin(cursor),
      end: fromMin(cursor + canRun),
      hours: Math.round((canRun / 60) * 10000) / 10000,
    });

    cursor += canRun;
    remaining -= canRun;
  }

  return { blocks, endHHMM: fromMin(cursor) };
}

// ============================================================
// TIME ENTRIES MAPPING (logic mới)
// ============================================================

/**
 * ✅ LOGIC MỚI — chia gá phôi theo số lượng:
 *  - N = ceil(so_luong) — số lần gá phôi
 *  - Gá phôi (setup) = O + T chia đều N lần
 *  - Chạy máy (work) = M chia đều N lần
 *  - N=1 → gá 1 lần đầu ca rồi chạy liên tục
 *  - N>1 → xen kẽ: gá → chạy → gá → chạy → ...
 *  - Tôn trọng nghỉ ăn cơm (ca ngày 11:30–12:00; ca đêm 19:00–19:30)
 */
const mapTimeEntries = (fields: OCRFieldsRaw, kind: 'setup' | 'work') => {
  // Case A: đã có explicit entries (ưu tiên trước)
  const keys = kind === 'setup'
    ? ['setup_time_entries', 'setupTimeEntries']
    : ['work_time_entries', 'workTimeEntries'];
  const input = getValue(fields, keys);
  if (Array.isArray(input) && input.length > 0) {
    const entries = input.map((entry: Record<string, any>) => ({
      start: getString(getValue(entry, ['start', 'thoiGianBatDau', 'thoi_gian_bat_dau'])),
      end: getString(getValue(entry, ['end', 'thoiGianKetThuc', 'thoi_gian_ket_thuc'])),
      hours: getNumber(getValue(entry, ['hours', 'soGio', 'so_gio'])),
    })).filter((e) => e.start || e.end || e.hours > 0);
    if (entries.length > 0) return entries;
  }

  const tools = Array.isArray(fields.dung_cu_cat) ? fields.dung_cu_cat : [];
  const totalStart = getString(getValue(fields, ['thoi_gian_bat_dau_tong']))
    || (Array.isArray(tools[0]?.tg_bat_dau) && tools[0].tg_bat_dau[0] ? String(tools[0].tg_bat_dau[0]) : '')
    || '';
  const ca = normalizeCa(getValue(fields, ['ca']));

  const O = parseMinutes(getValue(fields, ['thoi_gian_chinh_may_offset', 'thoiGianChinhMayOffset'])) ?? 0;
  const T = parseMinutes(getValue(fields, ['thoi_gian_thay_phoi_ga_phoi', 'thoiGianThayPhoiGaPhoi'])) ?? 0;
  const M = parseMinutes(getValue(fields, ['thoi_gian_thuc_te_chay_may', 'thoiGianThucTeChayMay'])) ?? 0;

  // Không có đủ data → fallback logic cũ (per-tool)
  if (!totalStart || (O + T + M === 0)) {
    if (kind === 'work') {
      const perTool: Array<{ start: string; end: string; hours: number }> = [];
      for (const t of tools) {
        const starts = Array.isArray(t?.tg_bat_dau) ? t.tg_bat_dau : [];
        const ends = Array.isArray(t?.tg_ket_thuc) ? t.tg_ket_thuc : [];
        const len = Math.min(starts.length, ends.length);
        for (let i = 0; i < len; i++) {
          const s = starts[i] ? String(starts[i]).trim() : '';
          const e = ends[i] ? String(ends[i]).trim() : '';
          if (s && e) {
            perTool.push({ start: s, end: e, hours: computeHoursFromClock(s, e) });
          }
        }
      }
      return perTool;
    }
    return [];
  }

  // Số lần gá phôi = ceil(so_luong)
  const soLuong = getNumber(getValue(fields, ['so_luong', 'soLuongHoanThanh']), 0);
  const N = Math.max(1, Math.ceil(soLuong || 0));

  // Chia đều O+T cho N lần gá, M cho N lần chạy
  const setupEach = (O + T) / N;
  const workEach = M / N;

  let cursor = totalStart;
  const setupBlocks: Array<{ start: string; end: string; hours: number }> = [];
  const workBlocks: Array<{ start: string; end: string; hours: number }> = [];

  for (let i = 0; i < N; i++) {
    // Gá phôi lần i
    if (setupEach > 0) {
      const res = allocateWork(cursor, setupEach, ca);
      setupBlocks.push(...res.blocks);
      cursor = res.endHHMM;
    }
    // Chạy máy lần i
    if (workEach > 0) {
      const res = allocateWork(cursor, workEach, ca);
      workBlocks.push(...res.blocks);
      cursor = res.endHHMM;
    }
  }

  return kind === 'setup' ? setupBlocks : workBlocks;
};

// ============================================================
// TOOL MAPPING
// ============================================================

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

    if (!ten || ten === '"' || ten === '”' || ten === "''") ten = prevTen;
    if (!loai || loai === '"' || loai === '”' || loai === "''") loai = prevLoai;

    if (ten) prevTen = ten;
    if (loai) prevLoai = loai;

    let ndv = getString(getValue(tool, ['noi_dung_cong_viec', 'noiDungCongViec'])).trim();
    ndv = ndv.replace(/^[-–—•]\s*/, '').trim();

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
      noiDungCongViec: ndv,
      donGia: getNumber(getValue(tool, ['donGia', 'don_gia'])),
      thanhTien: getNumber(getValue(tool, ['thanhTien', 'thanh_tien'])),
    };
  });
};

// ============================================================
// EXTRA HELPERS
// ============================================================

const computeHoursFromClock = (start: string, end: string): number => {
  const s = toMin(start);
  const e = toMin(end);
  const diff = e >= s ? e - s : (24 * 60 - s) + e;
  return Math.round((diff / 60) * 10000) / 10000;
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

const getMachiningDescription = (
  fields: OCRFieldsRaw,
  toolEntries: ReturnType<typeof mapToolEntries>,
): string => {
  const desc = getValue(fields, ['noi_dung_gia_cong', 'noiDungGiaCong']);
  if (desc) return getString(desc);
  return toolEntries
    .map((t) => (t.noiDungCongViec || '').trim())
    .filter(Boolean)
    .join('\n');
};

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

// ============================================================
// PUBLIC MAPPERS
// ============================================================

export function mapOcrFieldsToProductionFormData(fields: OCRFieldsRaw) {
  const toolEntries = mapToolEntries(fields);
  const setupEntries = mapTimeEntries(fields, 'setup');
  const workEntries = mapTimeEntries(fields, 'work');
  const projectCode = getString(getValue(fields, ['du_an', 'duAn']));

  return {
    ngayThang: toIsoDate(getValue(fields, ['ngay', 'ngayThang'])) || '',
    ca: normalizeCa(getValue(fields, ['ca'])),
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