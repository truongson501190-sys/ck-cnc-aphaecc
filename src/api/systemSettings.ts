import { requestBackend } from '@/lib/backendApi';

export interface SystemSettingsData {
  companyName: string;
  logoUrl: string;
  currency: 'VND' | 'USD' | 'EUR';
  theme: 'light' | 'dark';
  language: 'vi' | 'en';
  emailConfig: {
    smtpServer: string;
    port: string;
    fromAddress: string;
  };
  backupConfig: {
    enabled: boolean;
    frequency: 'daily' | 'weekly' | 'monthly';
    retentionDays: number;
  };
}

interface SystemSettingsResponse {
  settings: SystemSettingsData | null;
}

export async function loadSystemSettings(): Promise<SystemSettingsData | null> {
  const response = await requestBackend('/api/system-settings');
  const result = await response.json() as SystemSettingsResponse;
  return result.settings;
}

export async function saveSystemSettings(settings: SystemSettingsData): Promise<void> {
  await requestBackend('/api/system-settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ settings }),
  });
}
