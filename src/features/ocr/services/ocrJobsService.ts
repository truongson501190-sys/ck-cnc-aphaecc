import { supabase } from '@/supabase';

export interface CreateOcrJobInput {
  docType: string;
  imageUrl: string;
  parsedData: any;
  confidence: number;
}

export async function uploadOcrImage(
  file: File,
  userId: string,
): Promise<string> {
  const safeName = file.name.replace(/[^\w.\-]/g, '_');
  const path = `${userId}/${Date.now()}_${safeName}`;

  const { error } = await supabase.storage
    .from('ocr-uploads')
    .upload(path, file, { contentType: file.type, upsert: false });

  if (error) throw new Error(`Upload ảnh thất bại: ${error.message}`);

  const { data } = supabase.storage.from('ocr-uploads').getPublicUrl(path);
  return data.publicUrl;
}

export async function createOcrJob(input: CreateOcrJobInput): Promise<string> {
  const { data, error } = await supabase.rpc('create_ocr_job', {
    p_doc_type: input.docType,
    p_image_url: input.imageUrl,
    p_parsed_data: input.parsedData,
    p_confidence: input.confidence,
  });

  if (error) throw new Error(`Tạo ocr_job thất bại: ${error.message}`);
  return data as string;
}

export async function confirmOcrProduction(
  jobId: string,
  payload: Record<string, any>,
): Promise<string> {
  const { data, error } = await supabase.rpc('create_production_report_from_ocr', {
    p_job_id: jobId,
    p_payload: payload,
  });

  if (error) throw new Error(`Confirm OCR thất bại: ${error.message}`);
  return data as string;
}