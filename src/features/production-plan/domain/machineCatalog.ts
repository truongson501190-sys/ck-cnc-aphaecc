export type MachineCategory = 'large' | 'small' | 'portable' | 'other';

export interface MachineMasterItem {
  name: string;
  category: MachineCategory;
  aliases?: string[];
}

export const MACHINE_CATALOG: MachineMasterItem[] = [
  { name: 'Máy CNC FB160HC', category: 'large', aliases: ['BF160HC', 'FB160HC'] },
  { name: 'Máy CNC TOS VARNSDORF', category: 'large', aliases: ['TOS VARNSDORF', 'TOS'] },
  { name: 'Máy MITSUBISHI M-VB24/13', category: 'large', aliases: ['M-VB24/13', 'MITSUBISHI'] },
  { name: 'Máy Phay CNC LP5020', category: 'large', aliases: ['LP5020'] },
  { name: 'Máy Phay CNC SP2016', category: 'large', aliases: ['SP2016'] },
  { name: 'Máy Phay CNC Hision GNU', category: 'large', aliases: ['Hision GNU', 'GNU'] },
  { name: 'Máy doa Phay Union', category: 'large', aliases: ['Union'] },
  { name: 'Máy doa SHIBAURA B2', category: 'large', aliases: ['Shibaura B2', 'B2'] },
  { name: 'Máy tiện SHIBAURA TSS - 30/55A', category: 'large', aliases: ['SHIBAURA TSS', 'TSS-30/55A'] },
  { name: 'Máy tiện O-M-LTD', category: 'large', aliases: ['O-M-LTD', 'OM'] },
  { name: 'Máy tiện KOTOBUKI', category: 'large', aliases: ['KOTOBUKI'] },
  { name: 'Máy Tiện DAINICHI', category: 'large', aliases: ['DAINICHI'] },
  { name: 'Máy tiện Hankook', category: 'large', aliases: ['Hankook'] },
  { name: 'Máy bào UCHIDA', category: 'large', aliases: ['UCHIDA'] },
  { name: 'Máy khoan OGAWA', category: 'large', aliases: ['OGAWA'] },
  { name: 'Máy doa MODEL 2K636', category: 'large', aliases: ['2K636', 'MODEL 2K636'] },
  { name: 'Máy Phay Hision VMC1300II', category: 'small', aliases: ['Máy Phay Hisian VMC1300II', 'VMC1300II'] },
  { name: 'Máy Phay Hision VMC1200II', category: 'small', aliases: ['Máy Phay Hisian VMC1200II', 'VMC1200II'] },
  { name: 'Máy Phay CNC Hision VMC1000II/P', category: 'small', aliases: ['VMC1000II/P'] },
  { name: 'Máy Phay CNC Hision VMC1000II', category: 'small', aliases: ['VMC1000II'] },
  { name: 'MÁY PHAY DOOSAN', category: 'small', aliases: ['DOOSAN'] },
  { name: 'MÁY PHAY HITACHI SEIKI', category: 'small', aliases: ['HITACHI SEIKI', 'HITACHI'] },
  { name: 'MÁY PHAY OKK', category: 'small', aliases: ['OKK'] },
  { name: 'MÁY TIỆN DOOSAN LYNX 300', category: 'small', aliases: ['LYNX 300'] },
  { name: 'Máy tiện CNC HISION TC25', category: 'small', aliases: ['TC25', 'HISION TC25'] },
  { name: 'Máy tiện Okuma', category: 'small', aliases: ['Okuma'] },
  { name: 'Máy tiện LLA', category: 'small', aliases: ['LLA'] },
  { name: 'Máy Tiện Tuda', category: 'small', aliases: ['Tuda'] },
  { name: 'Máy cắt dây DATE', category: 'small', aliases: ['DATE'] },
  { name: 'Máy doa di động', category: 'portable' },
  { name: 'Portable Machine tool CLIMAX', category: 'portable', aliases: ['CLIMAX'] },
  { name: 'ID Mounted Electric portable Flange facing machine FLS-610', category: 'portable', aliases: ['FLS-610'] },
  { name: 'ID Mounted Electric Flange facing machine', category: 'portable' },
  { name: 'Manual Flange facing machine MFC-350', category: 'portable', aliases: ['MFC-350'] },
];

export interface ShiftOption {
  value: string;
  shortLabel: string;
  label: string;
  effectiveHours: number;
}

export const SHIFT_OPTIONS: ShiftOption[] = [
  { value: '8h/1shift', shortLabel: '8h/1ca (7.5h)', label: '8h/ 1shift (7.5h/ngày)', effectiveHours: 7.5 },
  { value: '8h/2shift', shortLabel: '8h/2ca (15h)', label: '8h/ 2shift (15h/ngày)', effectiveHours: 15 },
  { value: '10h/1shift', shortLabel: '10h/1ca (9h)', label: '10h/ 1shift (9h/ngày)', effectiveHours: 9 },
  { value: '10h/2shift', shortLabel: '10h/2ca (18h)', label: '10h/ 2shift (18h/ngày)', effectiveHours: 18 },
  { value: '12h/1shift', shortLabel: '12h/1ca (11h)', label: '12h/ 1shift (11h/ngày)', effectiveHours: 11 },
  { value: '12h/2shift', shortLabel: '12h/2ca (22h)', label: '12h/ 2shift (22h/ngày)', effectiveHours: 22 },
];

export interface ShiftRuleShape {
  regularHours: number;
  shiftsPerDay: 1 | 2;
}

export const SHIFT_TO_RULE: Record<string, ShiftRuleShape> = {
  '8h/1shift': { regularHours: 8, shiftsPerDay: 1 },
  '8h/2shift': { regularHours: 8, shiftsPerDay: 2 },
  '10h/1shift': { regularHours: 10, shiftsPerDay: 1 },
  '10h/2shift': { regularHours: 10, shiftsPerDay: 2 },
  '12h/1shift': { regularHours: 12, shiftsPerDay: 1 },
  '12h/2shift': { regularHours: 12, shiftsPerDay: 2 },
};

export const CATEGORY_LABELS: Record<MachineCategory, string> = {
  large: 'Máy Lớn',
  small: 'Máy Nhỏ',
  portable: 'Máy Di Động',
  other: 'Máy Khác',
};

// ---------------------------------------------------------------------------
// Nguồn động (DB) — Map tra cứu ĐỒNG BỘ, được nạp bởi hook useMachineCatalog.
// Khi Map rỗng (chưa nạp xong), các hàm bên dưới tự fallback về MACHINE_CATALOG.
// ---------------------------------------------------------------------------
const dynamicCategoryByName = new Map<string, MachineCategory>();
const dynamicCanonicalNameByName = new Map<string, string>();
// Các key là tên canonical (ten_may) — dùng để ưu tiên exact match trong normalizeMachineName.
const canonicalLookupKeys = new Set<string>();
// Các key bị nhiều máy giành nhau (alias trùng, không phải canonical) → KHÔNG remap để tránh đổi nhầm máy.
const ambiguousLookupKeys = new Set<string>();

export function normalizeLookupKey(value: string): string {
  return (value || '').trim().toLowerCase();
}

/**
 * Nạp danh mục máy từ DB vào Map đồng bộ để getMachineCategory/normalizeMachineName
 * tra cứu tức thời (không cần async). Truyền mảng rỗng để quay về fallback hardcode.
 *
 * Quy tắc chống xung đột:
 * - Tên canonical (ten_may) ghi TRƯỚC và luôn thắng alias.
 * - Alias chỉ điền vào key còn trống, KHÔNG ghi đè key đã tồn tại.
 * - Nếu một key (không phải canonical) bị nhiều máy tranh nhau → đánh dấu ambiguous để
 *   normalizeMachineName giữ nguyên input thay vì remap sai.
 */
export function syncMachineCatalog(records: MachineMasterItem[]): void {
  dynamicCategoryByName.clear();
  dynamicCanonicalNameByName.clear();
  canonicalLookupKeys.clear();
  ambiguousLookupKeys.clear();

  const collisions: string[] = [];
  const assignKey = (key: string, record: MachineMasterItem, isCanonicalKey: boolean) => {
    const lookupKey = normalizeLookupKey(key);
    if (!lookupKey) return;
    const existing = dynamicCanonicalNameByName.get(lookupKey);
    if (existing !== undefined) {
      if (existing !== record.name) {
        // Canonical luôn thắng: chỉ coi là ambiguous khi key KHÔNG phải tên canonical.
        if (!canonicalLookupKeys.has(lookupKey)) ambiguousLookupKeys.add(lookupKey);
        collisions.push(
          `"${key}" bị dùng bởi cả "${existing}" và "${record.name}" — giữ "${existing}"`
        );
      }
      return;
    }
    dynamicCategoryByName.set(lookupKey, record.category);
    dynamicCanonicalNameByName.set(lookupKey, record.name);
    if (isCanonicalKey) canonicalLookupKeys.add(lookupKey);
  };

  // Pass 1: tên canonical (ten_may) — ghi trước, luôn thắng.
  records.forEach((record) => assignKey(record.name, record, true));
  // Pass 2: aliases — chỉ điền chỗ trống, không ghi đè.
  records.forEach((record) => {
    (record.aliases ?? []).forEach((alias) => assignKey(alias, record, false));
  });

  if (collisions.length > 0) {
    console.warn('[machineCatalog] Phát hiện tên/alias máy bị trùng:', collisions);
  }
}

/**
 * Gộp nhiều nguồn danh mục máy thành một danh sách KHÔNG trùng, dùng cho mọi dropdown/filter.
 * Thứ tự mảng truyền vào = thứ tự ưu tiên (nguồn đứng trước thắng khi trùng key).
 * Key so trùng = normalizeLookupKey(name).
 */
export function mergeMachineCatalogSources(
  sources: MachineMasterItem[][]
): MachineMasterItem[] {
  const seen = new Set<string>();
  const result: MachineMasterItem[] = [];
  sources.forEach((source) => {
    (source ?? []).forEach((item) => {
      const name = (item?.name || '').trim();
      if (!name) return;
      const key = normalizeLookupKey(name);
      if (!key || seen.has(key)) return;
      seen.add(key);
      result.push({ name, category: item.category, aliases: item.aliases });
    });
  });
  return result;
}

export function getMachineCategory(machineName: string): MachineCategory {
  const normalized = normalizeLookupKey(machineName);
  // Ưu tiên dữ liệu động từ DB khi đã nạp.
  if (dynamicCategoryByName.size > 0) {
    return dynamicCategoryByName.get(normalized) ?? 'other';
  }
  // Fallback: danh mục hardcode khi DB chưa sẵn sàng.
  const found = MACHINE_CATALOG.find(
    (machine) =>
      machine.name.toLowerCase() === normalized ||
      machine.aliases?.some((alias) => alias.toLowerCase() === normalized)
  );
  return found ? found.category : 'other';
}

export function normalizeMachineName(machineName: string): string {
  const trimmed = (machineName || '').trim();
  const normalized = normalizeLookupKey(machineName);
  if (!normalized) return '';
  // Ưu tiên dữ liệu động từ DB khi đã nạp.
  if (dynamicCanonicalNameByName.size > 0) {
    // 1) Exact canonical match (tên ten_may) luôn thắng.
    if (canonicalLookupKeys.has(normalized)) {
      return dynamicCanonicalNameByName.get(normalized) ?? trimmed;
    }
    // 2) Key mơ hồ (alias trùng nhiều máy) → giữ nguyên input, KHÔNG remap.
    if (ambiguousLookupKeys.has(normalized)) return trimmed;
    // 3) Alias rõ ràng → trả canonical.
    return dynamicCanonicalNameByName.get(normalized) ?? trimmed;
  }
  // Fallback: khớp exact + fuzzy trên danh mục hardcode.
  const exact = MACHINE_CATALOG.find(
    (machine) =>
      machine.name.toLowerCase() === normalized ||
      machine.aliases?.some((alias) => alias.toLowerCase() === normalized)
  );
  if (exact) return exact.name;

  const compact = normalized.replace(/\s+/g, '');
  const fuzzy = MACHINE_CATALOG.find(
    (machine) =>
      machine.name.toLowerCase().replace(/\s+/g, '').includes(compact) ||
      machine.aliases?.some((alias) =>
        alias.toLowerCase().replace(/\s+/g, '') === compact
      )
  );
  return fuzzy ? fuzzy.name : trimmed;
}

export function normalizeShiftValue(shiftValue: string): string {
  const normalized = (shiftValue || '').replace(/\s+/g, '').replace(/ca$/i, 'shift').toLowerCase();
  const found = SHIFT_OPTIONS.find(
    (option) => option.value.replace(/\s+/g, '').toLowerCase() === normalized
  );
  return found ? found.value : '10h/2shift';
}

export function getEffectiveHoursPerDay(shiftValue: string): number {
  const normalized = normalizeShiftValue(shiftValue);
  const found = SHIFT_OPTIONS.find((option) => option.value === normalized);
  return found ? found.effectiveHours : 18;
}
