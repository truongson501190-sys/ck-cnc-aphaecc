import * as XLSX from 'xlsx';

export const EXCEL_EXPORT_BATCH_SIZE = 1000;

export interface ExcelPage<T> {
  rows: T[];
  totalCount: number;
}

export interface ExportToExcelOptions<T> {
  filename: string;
  sheetName: string;
  fetchPage: (offset: number, limit: number) => Promise<ExcelPage<T>>;
  mapRow: (row: T, index: number) => Record<string, unknown>;
  filterRow?: (row: T) => boolean;
  dateColumns?: string[];
  onProgress?: (completed: number, total: number) => void;
  onError?: (error: unknown) => void;
}

function formatExcelDate(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const datePart = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return value;

  const [year, month, day] = datePart.split('-');
  return `${day}/${month}/${year}`;
}

export async function exportToExcel<T>(
  options: ExportToExcelOptions<T>
): Promise<number> {
  const rows: Record<string, unknown>[] = [];
  let totalCount = 0;
  let offset = 0;

  do {
    let page: ExcelPage<T>;
    try {
      page = await options.fetchPage(offset, EXCEL_EXPORT_BATCH_SIZE);
    } catch (error) {
      options.onError?.(error);
      throw error;
    }

    totalCount = page.totalCount;
    for (const item of page.rows) {
      if (options.filterRow && !options.filterRow(item)) continue;

      const row = options.mapRow(item, rows.length);
      for (const column of options.dateColumns ?? []) {
        row[column] = formatExcelDate(row[column]);
      }
      rows.push(row);
    }

    offset += page.rows.length;
    options.onProgress?.(Math.min(offset, totalCount), totalCount);
    if (page.rows.length === 0) break;
  } while (offset < totalCount);

  if (rows.length === 0) return 0;

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(rows),
    options.sheetName
  );
  XLSX.writeFile(workbook, options.filename);
  return rows.length;
}
