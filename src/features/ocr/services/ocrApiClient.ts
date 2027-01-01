// src/features/ocr/services/ocrApiClient.ts

import { AIResponse } from '../types/documentTypes';
import { supabase } from '@/supabase';

// ============================================================
// CONFIG
// ============================================================

/**
 * Base URL backend FastAPI.
 * Đặt trong .env của frontend:
 *   VITE_BACKEND_URL=http://localhost:8000
 * Nếu không set, fallback về http://localhost:8000.
 *
 * ⚠️ LƯU Ý: trước đây mặc định là 8002 — đã sửa thành 8000 cho khớp
 * backend đang chạy (uvicorn main:app --port 8000).
 */
const BACKEND_URL =
  (import.meta.env.VITE_BACKEND_URL as string | undefined)?.replace(/\/+$/, '') ||
  'http://localhost:8000';

/**
 * Timeout cho mỗi request OCR (ms).
 * Gemini có thể mất 3–15s/ảnh; Ollama vision lâu hơn.
 */
const REQUEST_TIMEOUT_MS = 360_000; // allow the configured Ollama fallback to finish

const TAG = '[ocrApiClient]';

// ============================================================
// TYPES
// ============================================================

export interface HandwritingResponse {
  document_type: string;
  model_used: string;
  fields: Record<string, any>;
  needs_confirmation: boolean;
  suggested_action: 'AUTO_IMPORT' | 'NEED_CONFIRMATION';
}

// ============================================================
// HELPERS
// ============================================================

/**
 * fetch có timeout bằng AbortController — tránh treo UI khi backend không phản hồi.
 */
async function fetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Gợi ý chẩn đoán theo HTTP status — hiển thị trong log.
 */
function hintForStatus(status: number): string {
  switch (status) {
    case 400:
      return 'File không hợp lệ hoặc thiếu field "file".';
    case 401:
    case 403:
      return 'Auth Supabase sai/thiếu — kiểm tra session đăng nhập.';
    case 404:
      return `Path sai? Kiểm tra ${BACKEND_URL}/docs để xem path thật.`;
    case 413:
      return 'File quá lớn (>10MB).';
    case 422:
      return 'Không parse được kết quả OCR — thử ảnh rõ hơn.';
    case 500:
      return 'Backend lỗi — xem log uvicorn để có traceback.';
    case 503:
      return 'Model AI đang quá tải — chờ 1–2 phút rồi thử lại.';
    case 504:
      return 'Backend timeout — ảnh quá lớn hoặc model chậm.';
    default:
      return '';
  }
}

// ============================================================
// OCR API CLIENT
// ============================================================

class OCRApiClient {
  /**
   * Lấy Authorization header từ Supabase session (nếu có).
   * Nếu không có session → trả về {} (request không có auth).
   */
  private async getAuthHeaders(): Promise<Record<string, string>> {
    try {
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      if (token) {
        return { Authorization: `Bearer ${token}` };
      }
    } catch (err) {
      console.warn(`${TAG} ⚠️ Không lấy được Supabase session:`, err);
    }
    return {};
  }

  /**
   * Gửi ảnh lên backend OCR, nhận kết quả đã được chuẩn hoá về AIResponse.
   */
  async parseHandwriting(file: File): Promise<AIResponse> {
    const formData = new FormData();
    formData.append('file', file);

    try {
      const { error } = await supabase.auth.refreshSession();
      if (error) {
        console.warn(`${TAG} ⚠️ Không làm mới được Supabase session:`, error.message);
      }
    } catch (err) {
      console.warn(`${TAG} ⚠️ Refresh Supabase session thất bại:`, err);
    }

    const authHeaders = await this.getAuthHeaders();
    const url = `${BACKEND_URL}/api/ai/handwriting/read`;

    // ---- Log trước khi gọi ----
    console.log('════════════════════════════════════════════════════');
    console.log(`${TAG} 🌐 POST`, url);
    console.log(
      `${TAG} 📎 File:`,
      file.name,
      '|',
      file.size,
      'bytes |',
      file.type || '(no type)'
    );
    console.log(
      `${TAG} 🔐 Auth:`,
      authHeaders.Authorization ? 'Bearer ***' + authHeaders.Authorization.slice(-6) : '(none)'
    );
    console.log('════════════════════════════════════════════════════');

    // ---- Gọi backend ----
    let response: Response;
    try {
      response = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: authHeaders,
          body: formData,
        },
        REQUEST_TIMEOUT_MS
      );
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        console.error(
          `${TAG} ❌ Request timeout sau ${REQUEST_TIMEOUT_MS}ms`
        );
        throw new Error(
          `OCR timeout sau ${Math.round(REQUEST_TIMEOUT_MS / 1000)}s. Backend dang phan hoi cham; vui long thu lai sau.`
        );
      }
      console.error(`${TAG} ❌ FETCH FAILED (network):`, err);
      throw new Error(
        `Không kết nối được backend OCR tại ${BACKEND_URL}. ` +
          `Kiểm tra backend đã chạy chưa (uvicorn main:app --port 8000) và ` +
          `VITE_BACKEND_URL trong .env có đúng không.`
      );
    }

    // ---- Đọc body ----
    const rawBody = await response.text();
    console.log(`${TAG} 📡 HTTP`, response.status, response.statusText);
    console.log(`${TAG} 📦 Body (500 ký tự đầu):`, rawBody.slice(0, 500));
    if (rawBody.length > 500) {
      console.log(`${TAG} 📦 ... (còn`, rawBody.length - 500, 'ký tự nữa)');
    }

    // ---- Xử lý lỗi HTTP ----
    if (!response.ok) {
      let detail = rawBody;
      try {
        const parsed = JSON.parse(rawBody) as { detail?: string; message?: string };
        detail = parsed.detail || parsed.message || rawBody;
      } catch {
        // body không phải JSON — giữ nguyên text
      }

      if (response.status === 503 && detail.toLowerCase().includes('supabase')) {
        throw new Error(
          'Không xác thực được phiên đăng nhập (Supabase). Kiểm tra mạng rồi thử lại.'
        );
      }

      const hint = hintForStatus(response.status);
      console.error(`${TAG} ❌ HTTP ${response.status}:`, detail, '|', hint);

      throw new Error(
        `Backend OCR error: ${response.status} - ${detail}${hint ? ` (${hint})` : ''}`
      );
    }

    // ---- Parse JSON ----
    let data: HandwritingResponse;
    try {
      data = JSON.parse(rawBody) as HandwritingResponse;
    } catch (err) {
      console.error(`${TAG} ❌ JSON PARSE FAILED. Raw body:`, rawBody);
      throw new Error(
        `Backend trả về không phải JSON (HTTP ${response.status}): ${rawBody.slice(0, 200)}`
      );
    }

    // ---- Map sang AIResponse ----
    const aiResponse = this.mapHandwritingToAIResponse(data, file.name);
    console.log(
      `${TAG} ✅ OCR OK — model=${data.model_used}, fields=${Object.keys(data.fields ?? {}).length}, needs_confirmation=${data.needs_confirmation}`
    );
    return aiResponse;
  }

  /**
   * Map response thô của backend sang shape AIResponse mà ocrService.ts mong đợi.
   */
  private mapHandwritingToAIResponse(
    data: HandwritingResponse,
    _filename: string
  ): AIResponse {
    const confidence = data.needs_confirmation ? 0.7 : 0.85;
    const rawText = JSON.stringify(data.fields ?? {}, null, 2);
    const warnings = data.needs_confirmation
      ? ['Một số field không chắc chắn — cần user xác nhận']
      : [];

    const prediction = {
      documentType: data.document_type || 'bao_cao_gia_cong',
      fields: data.fields ?? {},
      confidence,
      raw_text: rawText,
      reasoning: [
        `Model: ${data.model_used}`,
        `Action: ${data.suggested_action}`,
        data.needs_confirmation
          ? 'Có field không chắc — cần user xác nhận'
          : 'Model tự tin — có thể auto import',
      ],
      reasoning_steps: [
        `1. Nhận dạng ảnh bằng ${data.model_used}`,
        `2. Trích xuất ${Object.keys(data.fields ?? {}).length} field`,
        `3. Đánh giá: needs_confirmation=${data.needs_confirmation}`,
      ],
      // validation là object, không phải string
      validation: {
        passed: !data.needs_confirmation,
        warnings,
      },
      modelVersion: data.model_used,
      action: data.suggested_action,
      status_message: data.needs_confirmation
        ? 'Cần xác nhận các field không chắc'
        : 'Sẵn sàng import',
      metadata: {
        model_used: data.model_used,
        needs_confirmation: data.needs_confirmation,
        suggested_action: data.suggested_action,
      },
    };

    return {
      success: true,
      scan_id: Date.now(),
      prediction,
    } as unknown as AIResponse;
  }

  /**
   * Health check — kiểm tra backend có sống không (GET /docs).
   */
  async healthCheck(): Promise<boolean> {
    try {
      const res = await fetchWithTimeout(
        `${BACKEND_URL}/docs`,
        { method: 'GET' },
        5_000
      );
      return res.ok;
    } catch {
      return false;
    }
  }

  /**
   * Method cũ — đã được thay bằng parseHandwriting().
   * Giữ lại để không phá code cũ nếu có chỗ còn gọi.
   */
  async parseDocument(_file: File): Promise<AIResponse> {
    throw new Error(
      'parseDocument() đã được thay bằng parseHandwriting(). Vui lòng gọi ocrService.processFile().'
    );
  }
}

export const ocrApiClient = new OCRApiClient();
