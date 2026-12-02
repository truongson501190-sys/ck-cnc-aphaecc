import { supabase } from '@/lib/supabase';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim().replace(/\/+$/, '') ?? '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() ?? '';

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
    if (
      parsed &&
      typeof parsed === 'object' &&
      'detail' in parsed &&
      typeof parsed.detail === 'string'
    ) {
      message = parsed.detail;
    }
  } catch {
    if (body) message = body;
  }
  throw new Error(message);
}
