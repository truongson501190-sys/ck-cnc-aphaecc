import { getBackendAccessToken, getBackendApiUrl } from '@/lib/backendAuth';

export async function requestBackend(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = getBackendAccessToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const response = await fetch(getBackendApiUrl(path), { ...init, headers });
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
