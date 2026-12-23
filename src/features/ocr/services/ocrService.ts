// src/features/ocr/services/ocrService.ts

import { ocrApiClient } from './ocrApiClient';
import type {
  OCRResult,
  OCRBatchResult,
  ParsedReportData,
  AIResponse,
} from '../types/documentTypes';

export type { OCRResult, OCRBatchResult, ParsedReportData, AIResponse } from '../types/documentTypes';
export type { DocumentType, DocumentTypeInfo, DocumentStructure, LineStructure, Measurement } from '../types/documentTypes';

export class OCRParser {
  parse(text: string): ParsedReportData {
    const fields: Record<string, unknown> = {};
    const patterns: Record<string, RegExp> = {
      date: /(?:ngày|date)\s*[:：]?\s*(\d{1,2})[ /.-](\d{1,2})[ /.-](\d{4})/i,
      shift: /ca\s*[:：]?\s*(\d+)/i,
      machine_code: /máy\s*[:：]?\s*([A-Z0-9-]+)/i,
      product_code: /(?:dự án|clue)\s*[:：_]?\s*([A-Z0-9-]+)/i,
      quantity: /(?:số\s*lượng|sl)\s*[:：]?\s*(\d+)/i,
      worker_name: /người\s*(?:vận\s*hành|nhận)\s*[:：]?\s*([A-Za-zÀ-ỹ\s]+)/i,
    };

    for (const [field, pattern] of Object.entries(patterns)) {
      const match = pattern.exec(text);
      if (match?.[1]) {
        fields[field] = field === 'quantity' ? Number(match[1]) : match[1].trim();
      }
    }

    return {
      type: 'bao_cao_gia_cong',
      fields,
      confidence: Math.min(Object.keys(fields).length / Object.keys(patterns).length, 1),
      raw_text: text,
      parsed_at: new Date().toISOString(),
      source: 'rule',
    };
  }
}

// ============================================================
// OCR SERVICE
// ============================================================

export class OCRService {
  async processFile(file: File, _page?: number): Promise<OCRResult> {
    const isImage =
      file.type.startsWith('image/') ||
      /\.(jpg|jpeg|png|bmp|tiff|webp|gif)$/i.test(file.name);

    if (!isImage) {
      return {
        status: 'error',
        message: `File "${file.name}" không được hỗ trợ.\nHiện chỉ hỗ trợ ảnh: JPG, PNG, WEBP, BMP, TIFF, GIF.`,
      };
    }

    try {
      console.log(`✨ Gọi Backend OCR xử lý "${file.name}"...`);

      const response: AIResponse = await ocrApiClient.parseHandwriting(file);

      if (response.success) {
        const parsedData: ParsedReportData = {
          type: response.prediction.documentType || 'bao_cao_gia_cong',
          fields: response.prediction.fields,
          confidence: response.prediction.confidence ?? 0.85,
          raw_text:
            response.prediction.raw_text ||
            JSON.stringify(response.prediction.fields, null, 2),
          parsed_at: new Date().toISOString(),
          source: 'ai_backend',
          reasoning: response.prediction.reasoning,
          metadata: response.prediction.metadata,
        };

        return {
          status: 'success',
          filename: file.name,
          file_type: 'image',
          text: parsedData.raw_text,
          length: parsedData.raw_text.length,
          parsed_data: parsedData,
          scan_id: String(response.scan_id || ''),
        };
      }

      return {
        status: 'error',
        message: 'Backend không trả về kết quả hợp lệ.',
      };
    } catch (error) {
      console.error('❌ Lỗi OCR:', error);
      return {
        status: 'error',
        message:
          error instanceof Error
            ? error.message
            : 'Lỗi OCR. Vui lòng thử lại với ảnh khác.',
      };
    }
  }

  /**
   * Xử lý nhiều file
   */
  async processFiles(files: File[]): Promise<OCRBatchResult> {
    const results: OCRResult[] = [];
    let successCount = 0;
    let errorCount = 0;
    const totalFiles = files.length;

    for (const [index, file] of files.entries()) {
      console.log(`🔄 Đang xử lý file ${index + 1}/${totalFiles}: ${file.name}`);
      const result = await this.processFile(file);
      if (result.status === 'success') {
        successCount++;
      } else {
        errorCount++;
      }
      results.push({
        ...result,
        filename: result.filename || file.name,
      });
    }

    return {
      results,
      totalFiles,
      successCount,
      errorCount,
    };
  }

  /**
   * Gửi sửa của user để AI học (chưa bật lại)
   */
  async learn(
    _scanId: string,
    _corrections: Record<string, any>,
    _userId: string = 'system'
  ): Promise<void> {
    throw new Error('Chức năng AI học từ chỉnh sửa đã được tắt.');
  }

  /**
   * Nhập dữ liệu đã xác nhận vào ERP (chưa bật lại)
   */
  async importToERP(
    _scanId: string,
    _data: Record<string, any>,
    _userId: string = 'system'
  ): Promise<{ transaction_id: string }> {
    throw new Error('Nhập dữ liệu bằng AI đã được tắt.');
  }

  /**
   * Lấy một field từ dữ liệu đã parse
   */
  getField<T = any>(data: ParsedReportData, field: string, defaultValue?: T): T | undefined {
    return data.fields?.[field] ?? defaultValue;
  }
}

// ⚠️ QUAN TRỌNG: DÒNG CUỐI NÀY PHẢI CÓ — NẾU THIẾU SẼ GÂY LỖI
// "does not provide an export named 'ocrService'"
export const ocrService = new OCRService();