export const BACKEND_ACCESS_TOKEN_KEY = 'backendAccessToken';

export function getBackendApiUrl(path: string): string {
  const configuredUrl = import.meta.env.VITE_AI_API_URL?.trim().replace(/\/+$/, '');
  const baseUrl = configuredUrl || (import.meta.env.DEV ? 'http://localhost:8002' : '');
  if (!baseUrl) {
    throw new Error('Thiếu cấu hình VITE_AI_API_URL cho backend trong môi trường production.');
  }
  return `${baseUrl}/${path.replace(/^\/+/, '')}`;
}

export function getBackendAccessToken(): string | null {
  if (typeof window === 'undefined') return null;
  return (
    window.localStorage.getItem(BACKEND_ACCESS_TOKEN_KEY) ||
    window.sessionStorage.getItem(BACKEND_ACCESS_TOKEN_KEY)
  );
}

export function getBackendAuthHeaders(): Record<string, string> {
  const token = getBackendAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}
