// src/features/ocr/services/ocrApiClient.ts

import { AIResponse } from '../types/documentTypes';
import { getBackendApiUrl, getBackendAuthHeaders } from '@/lib/backendAuth';

export interface OCRResponse {
  success: boolean;
  text: string;
  fields: Record<string, any>;
  confidence: number;
  needs_review: boolean;
  error: string;
  processing_time: number;
  reasoning: string;
}

class OCRApiClient {
  async parseDocument(file: File): Promise<AIResponse> {
    const formData = new FormData();
    formData.append('file', file);

    const response = await fetch(getBackendApiUrl('/api/ai/document/parse'), {
      method: 'POST',
      headers: getBackendAuthHeaders(),
      body: formData,
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Backend error: ${response.status} - ${error}`);
    }

    const data = await response.json();
    return data;
  }

  async learn(documentId: string, correctedFields: Record<string, any>, userId: string) {
    const response = await fetch(getBackendApiUrl('/api/ai/learn'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getBackendAuthHeaders() },
      body: JSON.stringify({
        document_id: documentId,
        corrected_fields: correctedFields,
        user_id: userId,
      }),
    });

    return response.json();
  }

  async getStats() {
    const response = await fetch(getBackendApiUrl('/assistant/stats'), {
      headers: getBackendAuthHeaders(),
    });
    return response.json();
  }

  private fileToBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
    });
  }
}

export const ocrApiClient = new OCRApiClient();