import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Maximize2, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import ProductionForm from '@/modules/reports/ProductionForm';
import { mapOcrFieldsToProductionFormData } from '@/features/ocr/routing/productionMapper';
import type { OCRResult } from '@/features/ocr/services/ocrService';

interface OCRReviewModalProps {
  file: File;
  ocrResult: OCRResult;
  isSaving: boolean;
  onConfirm: (editedFormData: any) => void;
  onCancel: () => void;
}

const OCRReviewModal: React.FC<OCRReviewModalProps> = ({
  file,
  ocrResult,
  isSaving,
  onConfirm,
  onCancel,
}) => {
  const [previewUrl, setPreviewUrl] = useState('');
  const [isZoomed, setIsZoomed] = useState(false);
  const fields = ocrResult.parsed_data?.fields ?? {};
  const confidence = Number(ocrResult.parsed_data?.confidence ?? 0);
  const initialData = useMemo(
    () => mapOcrFieldsToProductionFormData(fields),
    [fields],
  );

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ocr-review-title"
      tabIndex={-1}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-2 backdrop-blur-sm sm:p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isSaving) onCancel();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          if (isZoomed) setIsZoomed(false);
          else if (!isSaving) onCancel();
        }
      }}
    >
      <div className="flex max-h-[96vh] w-full max-w-7xl flex-col overflow-hidden rounded-xl bg-white text-slate-900 shadow-2xl">
        <header className="flex shrink-0 items-center justify-between border-b px-5 py-3">
          <div>
            <h2 id="ocr-review-title" className="text-lg font-semibold">
              Kiểm tra dữ liệu OCR
            </h2>
            <p className="text-xs text-slate-500">{file.name}</p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Đóng"
            disabled={isSaving}
            onClick={onCancel}
          >
            <X className="h-5 w-5" />
          </Button>
        </header>

        <section className="sticky top-0 z-10 shrink-0 border-b bg-white px-4 py-3 shadow-sm">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">Ảnh gốc</h3>
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                className={confidence >= 0.85
                  ? 'bg-green-100 text-green-800 hover:bg-green-100'
                  : 'bg-amber-100 text-amber-900 hover:bg-amber-100'}
              >
                Confidence: {Math.round(confidence * 100)}%
              </Badge>
              {confidence < 0.85 && (
                <Badge className="bg-amber-100 text-amber-900 hover:bg-amber-100">
                  ⚠️ Confidence thấp — kiểm tra kỹ
                </Badge>
              )}
            </div>
          </div>
          <button
            type="button"
            className="group relative flex max-h-[40vh] min-h-24 w-full items-center justify-center overflow-hidden rounded-lg border bg-slate-100"
            aria-label="Phóng to ảnh OCR"
            onClick={() => setIsZoomed(true)}
          >
            {previewUrl && (
              <img
                src={previewUrl}
                alt={`Ảnh OCR: ${file.name}`}
                className="max-h-[40vh] w-full object-contain"
              />
            )}
            <span className="absolute bottom-2 right-2 rounded-md bg-black/60 p-2 text-white opacity-80 transition group-hover:opacity-100">
              <Maximize2 className="h-4 w-4" />
            </span>
          </button>
        </section>

        <div className="relative min-h-0 flex-1 overflow-y-auto" aria-busy={isSaving}>
          <ProductionForm
            initialData={initialData}
            onSubmit={(formData) => {
              if (!isSaving) onConfirm(formData);
            }}
            onCancel={() => {
              if (!isSaving) onCancel();
            }}
          />
          {isSaving && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-white/75 text-slate-800">
              <Loader2 className="mb-2 h-8 w-8 animate-spin" />
              <p className="font-medium">Đang lưu nhật ký OCR...</p>
            </div>
          )}
        </div>
      </div>

      {isZoomed && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/90 p-3"
          onClick={() => setIsZoomed(false)}
        >
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Đóng ảnh phóng to"
            className="absolute right-4 top-4 text-white hover:bg-white/20 hover:text-white"
            onClick={() => setIsZoomed(false)}
          >
            <X className="h-6 w-6" />
          </Button>
          {previewUrl && (
            <img
              src={previewUrl}
              alt={`Ảnh OCR phóng to: ${file.name}`}
              className="max-h-full max-w-full object-contain"
              onClick={(event) => event.stopPropagation()}
            />
          )}
        </div>
      )}
    </div>
  );
};

export default OCRReviewModal;
