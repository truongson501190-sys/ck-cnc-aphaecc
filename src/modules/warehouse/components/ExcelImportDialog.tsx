import { useState, type ChangeEvent } from 'react';
import * as XLSX from 'xlsx';
import { toast } from 'sonner';
import { FileSpreadsheet, Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';

export type WarehouseDocumentType = 'IN' | 'OUT' | 'TRANSFER';

export interface ExcelImportRow {
  ngayNhap?: string;
  ngayXuat?: string;
  ngayChuyen?: string;
  tenChungLoai: string;
  soLuong: number;
  donVi: string;
  donGia: number;
  thanhTien: number;
  khoNhap?: string;
  khoXuat?: string;
  nguoiNhap?: string;
  nguoiXuat?: string;
  nguoiThucHien?: string;
  nguoiNhan?: string;
  nhaCungCap?: string;
  ghiChu?: string;
  jobNo?: string;
  duAn?: string;
}

interface ExcelImportDialogProps {
  documentType: WarehouseDocumentType;
  disabled?: boolean;
  onImportSuccess: (rows: ExcelImportRow[]) => Promise<void>;
}

type ImportField = keyof ExcelImportRow;
type DateField = 'ngayNhap' | 'ngayXuat' | 'ngayChuyen';

const requiredFields: Record<WarehouseDocumentType, ImportField[]> = {
  IN: ['ngayNhap', 'tenChungLoai', 'soLuong', 'donVi', 'donGia'],
  OUT: ['ngayXuat', 'tenChungLoai', 'donVi', 'donGia'],
  TRANSFER: ['tenChungLoai', 'soLuong', 'donVi', 'khoXuat', 'khoNhap'],
};

const requiredFieldLabels: Partial<Record<ImportField, string>> = {
  ngayNhap: 'Ngày',
  ngayXuat: 'Ngay',
  tenChungLoai: 'Chung Loại / Tên vật tư',
  soLuong: 'So Luong / Số lượng',
  donVi: 'Don vi / Đơn vị',
  donGia: 'Don gia',
  khoXuat: 'Kho xuất',
  khoNhap: 'Kho nhập',
};

const displayConfig: Record<
  WarehouseDocumentType,
  { title: string; filename: string; template: Record<string, string | number>[] }
> = {
  IN: {
    title: 'Import phiếu nhập từ Excel',
    filename: 'mau_phieu_nhap.xlsx',
    template: [{
      'Ngày': '22/01/2025',
      'Chung Loại': 'HK phay RPMT1204MOE-JS VP15TF',
      'So Luong': 50,
      'Don vi': 'Viên',
      'Don gia': 65000,
      'Thanh Tien': 3250000,
      'Kho nhập': 'Kho Tổng',
      'Nhà cung cấp': 'Công ty ABC',
      'Ghi chú': 'Nhập lô hàng mới',
    }],
  },
  OUT: {
    title: 'Import phiếu xuất từ Excel',
    filename: 'mau_phieu_xuat.xlsx',
    template: [{
      'Ngay': '02/01/2025',
      'Chung Loai': 'Mũi khoan 13.5 (HSS Nachi TD)',
      'So Luong': 1,
      'Don vi': 'Cây',
      'Job No': 'AL-5399',
      'Don gia': 395000,
      'Thanh Tien': 395000,
      'Xuat Kho': 'CNC',
      'Nguoi Nhan': 'Lê Chí Công',
      'Nguoi Xuat': 'Nguyễn Viết Nam',
    }],
  },
  TRANSFER: {
    title: 'Import phiếu chuyển kho từ Excel',
    filename: 'mau_phieu_chuyen.xlsx',
    template: [{
      'Ngày chuyển': '02/01/2025',
      'Dự án': 'Dự án chính',
      'Kho xuất': 'Kho Tổng',
      'Kho nhập': 'Kho CNC',
      'Người thực hiện': 'Admin',
      'Tên vật tư': 'Mũi khoan 13.5 (HSS Nachi TD)',
      'Số lượng': 1,
      'Đơn vị': 'Cây',
      'Ghi chú': '',
    }],
  },
};

function normalizeHeader(header: string): string {
  return header
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getField(header: string, documentType: WarehouseDocumentType): ImportField | null {
  const normalized = normalizeHeader(header);
  if (['ngay', 'date', 'ngay giao dich'].includes(normalized)) {
    return documentType === 'IN' ? 'ngayNhap' : documentType === 'OUT' ? 'ngayXuat' : 'ngayChuyen';
  }
  if (normalized === 'xuat kho') return documentType === 'IN' ? null : 'khoXuat';

  const fields: Record<string, ImportField> = {
    'ngay nhap': 'ngayNhap',
    'ngay xuat': 'ngayXuat',
    'ngay chuyen': 'ngayChuyen',
    'chung loai': 'tenChungLoai',
    'ten vat tu': 'tenChungLoai',
    'product': 'tenChungLoai',
    'so luong': 'soLuong',
    'quantity': 'soLuong',
    'don vi': 'donVi',
    'unit': 'donVi',
    'don gia': 'donGia',
    'unit price': 'donGia',
    'thanh tien': 'thanhTien',
    'amount': 'thanhTien',
    'kho nhap': 'khoNhap',
    'kho xuat': 'khoXuat',
    'nguoi nhap': 'nguoiNhap',
    'nguoi xuat': 'nguoiXuat',
    'nguoi thuc hien': 'nguoiThucHien',
    'nguoi nhan': 'nguoiNhan',
    'nha cung cap': 'nhaCungCap',
    'ghi chu': 'ghiChu',
    'job no': 'jobNo',
    'du an': 'duAn',
  };
  return fields[normalized] ?? null;
}

function parseDate(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  }
  if (typeof value === 'number') {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed) {
      return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
  }

  const text = String(value ?? '').trim();
  if (!text) return null;
  const localDate = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (localDate) {
    const day = Number(localDate[1]);
    const month = Number(localDate[2]);
    const year = Number(localDate[3]);
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function parseNumber(value: unknown, fallback: number): number {
  if (value === null || value === undefined || String(value).trim() === '') return fallback;
  if (typeof value === 'number') return Number.isFinite(value) ? value : Number.NaN;
  const number = Number(String(value ?? '').replace(/,/g, '').trim());
  return Number.isFinite(number) ? number : Number.NaN;
}

function dateField(documentType: WarehouseDocumentType): DateField {
  return documentType === 'IN' ? 'ngayNhap' : documentType === 'OUT' ? 'ngayXuat' : 'ngayChuyen';
}

function parseRows(
  rawRows: Record<string, unknown>[],
  documentType: WarehouseDocumentType,
): { rows: ExcelImportRow[]; errors: string[] } {
  const headerFields = new Set(
    Object.keys(rawRows[0] ?? {}).map(header => getField(header, documentType)).filter(Boolean),
  );
  const missingFields = requiredFields[documentType].filter(field => !headerFields.has(field));
  if (missingFields.length) {
    const labels = missingFields.map(field => requiredFieldLabels[field] ?? field);
    return { rows: [], errors: [`Thiếu cột bắt buộc: ${labels.join(', ')}`] };
  }

  const errors: string[] = [];
  const rows = rawRows.flatMap((rawRow, index) => {
    const values: Partial<Record<ImportField, unknown>> = {};
    for (const [header, value] of Object.entries(rawRow)) {
      const field = getField(header, documentType);
      if (field) values[field] = value;
    }

    const productName = String(values.tenChungLoai ?? '').trim();
    const rawQuantity = values.soLuong;
    const missingQuantity = String(rawQuantity ?? '').trim() === '';
    const quantity = parseNumber(values.soLuong, documentType === 'IN' ? 0 : 1);
    const unit = String(values.donVi ?? '').trim();
    const unitCost = parseNumber(values.donGia, 0);
    const rawAmount = parseNumber(values.thanhTien, 0);
    const hasAmount = String(values.thanhTien ?? '').trim() !== '';
    const invalidAmount = hasAmount && (!Number.isFinite(rawAmount) || rawAmount < 0);
    const fromWarehouse = String(values.khoXuat ?? '').trim();
    const toWarehouse = String(values.khoNhap ?? '').trim();
    const rawDate = values[dateField(documentType)];
    const parsedDate = parseDate(rawDate);
    if (!productName) errors.push(`Dòng ${index + 2}: thiếu tên vật tư.`);
    if (!Number.isFinite(quantity) || quantity <= 0) errors.push(`Dòng ${index + 2}: số lượng phải lớn hơn 0.`);
    if (documentType === 'TRANSFER' && missingQuantity) errors.push(`Dòng ${index + 2}: thiếu số lượng.`);
    if (!unit && documentType !== 'OUT') errors.push(`Dòng ${index + 2}: thiếu đơn vị.`);
    if (!Number.isFinite(unitCost) || unitCost < 0 || (documentType === 'IN' && unitCost === 0)) {
      errors.push(`Dòng ${index + 2}: đơn giá không hợp lệ.`);
    }
    if (invalidAmount) errors.push(`Dòng ${index + 2}: thành tiền không hợp lệ.`);
    if (documentType === 'TRANSFER' && !fromWarehouse) errors.push(`Dòng ${index + 2}: thiếu kho xuất.`);
    if (documentType === 'TRANSFER' && !toWarehouse) errors.push(`Dòng ${index + 2}: thiếu kho nhập.`);
    if (documentType === 'TRANSFER' && fromWarehouse && fromWarehouse === toWarehouse) {
      errors.push(`Dòng ${index + 2}: kho xuất và kho nhập phải khác nhau.`);
    }
    if (String(rawDate ?? '').trim() && !parsedDate) errors.push(`Dòng ${index + 2}: ngày không hợp lệ.`);

    if (
      !productName ||
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      (documentType === 'TRANSFER' && missingQuantity) ||
      (!unit && documentType !== 'OUT') ||
      !Number.isFinite(unitCost) ||
      unitCost < 0 ||
      (documentType === 'IN' && unitCost === 0) ||
      invalidAmount ||
      (documentType === 'TRANSFER' && (!fromWarehouse || !toWarehouse || fromWarehouse === toWarehouse)) ||
      (String(rawDate ?? '').trim() !== '' && !parsedDate)
    ) {
      return [];
    }

    const amount = rawAmount || quantity * unitCost;
    const row: ExcelImportRow = {
      tenChungLoai: productName,
      soLuong: quantity,
      donVi: unit,
      donGia: unitCost,
      thanhTien: amount,
      khoNhap: toWarehouse,
      khoXuat: fromWarehouse,
      nguoiNhap: String(values.nguoiNhap ?? '').trim(),
      nguoiXuat: String(values.nguoiXuat ?? '').trim(),
      nguoiThucHien: String(values.nguoiThucHien ?? '').trim(),
      nguoiNhan: String(values.nguoiNhan ?? '').trim(),
      nhaCungCap: String(values.nhaCungCap ?? '').trim(),
      ghiChu: String(values.ghiChu ?? '').trim(),
      jobNo: String(values.jobNo ?? '').trim(),
      duAn: String(values.duAn ?? '').trim(),
    };
    row[dateField(documentType)] = parsedDate ?? new Date().toISOString().slice(0, 10);
    return [row];
  });

  return { rows, errors };
}

export function ExcelImportDialog({
  documentType,
  disabled = false,
  onImportSuccess,
}: ExcelImportDialogProps) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<ExcelImportRow[]>([]);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [isImporting, setIsImporting] = useState(false);
  const config = displayConfig[documentType];

  const reset = () => {
    setRows([]);
    setValidationErrors([]);
  };

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen && isImporting) return;
    setOpen(isOpen);
    if (!isOpen && !isImporting) reset();
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    try {
      const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        toast.error('File Excel không có trang tính.');
        return;
      }
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
        workbook.Sheets[firstSheetName],
        { defval: '' },
      );
      if (!rawRows.length) {
        reset();
        toast.error('File Excel không có dữ liệu.');
        return;
      }

      const result = parseRows(rawRows, documentType);
      setRows(result.rows);
      setValidationErrors(result.errors);
      if (!result.rows.length) {
        toast.error(result.errors[0] ?? 'Không có dữ liệu hợp lệ để import.');
      } else if (result.errors.length) {
        toast.warning(`Phát hiện ${result.errors.length} lỗi dữ liệu. Các dòng lỗi sẽ không được import.`);
      } else {
        toast.success(`Đã đọc ${result.rows.length} dòng dữ liệu hợp lệ.`);
      }
    } catch (error) {
      reset();
      toast.error(`Lỗi đọc file Excel: ${error instanceof Error ? error.message : 'Lỗi không xác định'}`);
    }
  };

  const handleImport = async () => {
    if (!rows.length) return;
    setIsImporting(true);
    try {
      await onImportSuccess(rows);
      setOpen(false);
      reset();
    } catch (error) {
      toast.error(`Lỗi import dữ liệu: ${error instanceof Error ? error.message : 'Lỗi không xác định'}`);
    } finally {
      setIsImporting(false);
    }
  };

  const previewDateField = dateField(documentType);
  const previewColumns: { label: string; getValue: (row: ExcelImportRow) => string | number | undefined }[] = [
    { label: 'Ngày', getValue: row => row[previewDateField] },
    { label: 'Tên vật tư', getValue: row => row.tenChungLoai },
    { label: 'Số lượng', getValue: row => row.soLuong },
    { label: 'Đơn vị', getValue: row => row.donVi },
    ...(documentType === 'IN'
      ? [
          { label: 'Kho nhập', getValue: (row: ExcelImportRow) => row.khoNhap },
          { label: 'Đơn giá', getValue: (row: ExcelImportRow) => row.donGia },
        ]
      : documentType === 'OUT'
        ? [
            { label: 'Job No', getValue: (row: ExcelImportRow) => row.jobNo },
            { label: 'Kho xuất', getValue: (row: ExcelImportRow) => row.khoXuat },
            { label: 'Đơn giá', getValue: (row: ExcelImportRow) => row.donGia },
          ]
        : [
            { label: 'Kho xuất', getValue: (row: ExcelImportRow) => row.khoXuat },
            { label: 'Kho nhập', getValue: (row: ExcelImportRow) => row.khoNhap },
          ]),
  ];

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          className="border-blue-500 text-blue-600 hover:bg-blue-50"
          disabled={disabled}
        >
          <Upload className="mr-2 h-4 w-4" /> Import Excel
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto bg-white p-6 text-black">
        <DialogHeader>
          <DialogTitle>{config.title}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <label className="block cursor-pointer rounded-lg border-2 border-dashed border-gray-300 bg-gray-50 p-8 text-center hover:border-blue-400">
            <input type="file" accept=".xlsx,.xls" onChange={handleFileChange} className="hidden" />
            <Upload className="mx-auto h-10 w-10 text-gray-400" />
            <span className="mt-2 block text-sm text-gray-600">Chọn file Excel (.xlsx, .xls)</span>
          </label>

          <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
            <p>
              <strong>Cột bắt buộc:</strong>{' '}
              {requiredFields[documentType].map(field => requiredFieldLabels[field] ?? field).join(', ')}
            </p>
            {documentType === 'OUT' && <p className="text-xs">Nếu thiếu cột số lượng, hệ thống dùng mặc định 1.</p>}
            <Button
              type="button"
              variant="link"
              className="h-auto p-0 text-blue-700"
              onClick={() => {
                const worksheet = XLSX.utils.json_to_sheet(config.template);
                const workbook = XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(workbook, worksheet, 'Sheet1');
                XLSX.writeFile(workbook, config.filename);
              }}
            >
              <FileSpreadsheet className="mr-1 h-4 w-4" /> Tải file mẫu
            </Button>
          </div>

          {validationErrors.length > 0 && (
            <div className="max-h-32 overflow-y-auto rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
              <p className="mb-1 font-semibold">Các dòng không hợp lệ sẽ bị bỏ qua:</p>
              <ul className="list-inside list-disc">
                {validationErrors.slice(0, 10).map((error, index) => <li key={`${error}-${index}`}>{error}</li>)}
              </ul>
              {validationErrors.length > 10 && <p className="mt-1">Còn {validationErrors.length - 10} lỗi khác.</p>}
            </div>
          )}

          {rows.length > 0 && (
            <div className="rounded-lg border bg-white p-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-medium">Xem trước {rows.length} dòng hợp lệ</span>
                <Button type="button" size="sm" variant="ghost" onClick={reset} className="text-red-600">
                  <X className="mr-1 h-4 w-4" /> Xóa
                </Button>
              </div>
              <div className="max-h-60 overflow-auto rounded border">
                <table className="min-w-full divide-y divide-gray-200 text-sm">
                  <thead className="sticky top-0 bg-gray-50">
                    <tr>
                      <th className="px-3 py-2 text-left">STT</th>
                      {previewColumns.map(column => <th key={column.label} className="px-3 py-2 text-left">{column.label}</th>)}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {rows.slice(0, 10).map((row, index) => (
                      <tr key={`${row.tenChungLoai}-${index}`}>
                        <td className="px-3 py-2">{index + 1}</td>
                        {previewColumns.map(column => (
                          <td key={column.label} className="px-3 py-2">
                            {column.getValue(row) ?? ''}
                          </td>
                        ))}
                      </tr>
                    ))}
                    {rows.length > 10 && (
                      <tr><td colSpan={previewColumns.length + 1} className="px-3 py-2 text-center text-gray-500">... và {rows.length - 10} dòng khác</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-3 border-t pt-4">
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={isImporting}>
              Hủy
            </Button>
            <Button type="button" onClick={() => void handleImport()} disabled={!rows.length || isImporting} className="bg-green-600 text-white hover:bg-green-700">
              {isImporting ? 'Đang import...' : `Import ${rows.length || ''} dòng`}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
