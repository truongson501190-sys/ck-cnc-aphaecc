import { supabase, supabaseAnonKey, supabaseUrl } from '@/lib/supabase';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatPostgrestError(errorText: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(errorText);
  } catch {
    return errorText;
  }

  if (!isRecord(parsed)) return errorText;
  const message = typeof parsed.message === 'string' ? parsed.message : '';
  if (/insufficient stock/i.test(message)) return 'Không đủ tồn kho để hủy phiếu.';
  if (/stock document not found/i.test(message)) return 'Không tìm thấy phiếu kho.';

  const parts: string[] = [];
  if (typeof parsed.code === 'string') parts.push(parsed.code);
  if (message) parts.push(message);
  if (typeof parsed.hint === 'string' && parsed.hint) parts.push(parsed.hint);
  return parts.length ? parts.join(' — ') : errorText;
}

export async function requestBackend(path: string, init: RequestInit = {}): Promise<Response> {
  if (!supabase || !supabaseUrl || !supabaseAnonKey) {
    throw new Error('Supabase is not configured for backend APIs.');
  }

  const { data, error } = await supabase.auth.getSession();
  if (error) throw new Error(`Could not read the Supabase session: ${error.message}`);
  if (!data.session) throw new Error('Your session has expired. Please sign in again.');

  const headers = new Headers(init.headers);
  headers.set('apikey', supabaseAnonKey);
  headers.set('Authorization', `Bearer ${data.session.access_token}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(
    `${supabaseUrl}/functions/v1/erp-api?path=${encodeURIComponent(path)}`,
    { ...init, headers },
  );
  if (response.ok) return response;

  const body = await response.text();
  let message = `Backend request failed (${response.status})`;
  try {
    const parsed: unknown = JSON.parse(body);
    if (isRecord(parsed)) {
      if (
        parsed.detail === 'PostgREST Error' &&
        typeof parsed.postgrest_error === 'string'
      ) {
        message = formatPostgrestError(parsed.postgrest_error);
      } else if (typeof parsed.detail === 'string') {
        message = parsed.detail;
      }
    }
  } catch {
    if (body) message = body;
  }
  throw new Error(message);
}
