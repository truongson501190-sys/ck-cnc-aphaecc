// src/supabase.ts
import { createClient } from '@supabase/supabase-js'

declare const __SUPABASE_URL__: string | undefined
declare const __SUPABASE_PUBLIC_KEY__: string | undefined

// Vite chèn đúng import.meta.env.VITE_* ở cả dev lẫn build; fallback sang biến define
// (dùng typeof để tránh ReferenceError khi dev không thay thế token __SUPABASE_*__).
const rawSupabaseUrl =
  import.meta.env.VITE_SUPABASE_URL ??
  (typeof __SUPABASE_URL__ !== 'undefined' ? __SUPABASE_URL__ : '')
const rawSupabaseAnonKey =
  import.meta.env.VITE_SUPABASE_ANON_KEY ??
  (typeof __SUPABASE_PUBLIC_KEY__ !== 'undefined' ? __SUPABASE_PUBLIC_KEY__ : '')

export const supabaseUrl = String(rawSupabaseUrl).trim().replace(/\/+$/, '')
export const supabaseAnonKey = String(rawSupabaseAnonKey).trim()
// Chỉ blacklist placeholder, KHÔNG blacklist project thật
const isDeadSupabaseHost = /your-project-id/i.test(supabaseUrl)

export const hasSupabaseConfig = Boolean(supabaseUrl && supabaseAnonKey && !isDeadSupabaseHost)

console.log('🔍 Supabase Config:')
console.log('  URL:', supabaseUrl ? '✅ exists' : '❌ missing')
console.log('  Key:', supabaseAnonKey ? '✅ exists' : '❌ missing')

if (!hasSupabaseConfig) {
  console.warn('⚠️ Supabase is disabled until a valid project URL and anon key are configured.')
}

const authStorage = {
  getItem(key: string): string | null {
    if (typeof window === 'undefined') return null
    const preferred = window.localStorage.getItem('rememberLogin') === 'true'
      ? window.localStorage
      : window.sessionStorage
    return preferred.getItem(key) ||
      window.localStorage.getItem(key) ||
      window.sessionStorage.getItem(key)
  },
  setItem(key: string, value: string): void {
    if (typeof window === 'undefined') return
    const preferred = window.localStorage.getItem('rememberLogin') === 'true'
      ? window.localStorage
      : window.sessionStorage
    const other = preferred === window.localStorage
      ? window.sessionStorage
      : window.localStorage
    other.removeItem(key)
    preferred.setItem(key, value)
  },
  removeItem(key: string): void {
    if (typeof window === 'undefined') return
    window.localStorage.removeItem(key)
    window.sessionStorage.removeItem(key)
  },
}

export const supabase = hasSupabaseConfig
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: { storage: authStorage },
    })
  : null as any

export const getSupabase = () => supabase

export const loadDataFromSupabase = async (tableName: string) => {
  if (!supabase) return []
  try {
    const { data, error } = await supabase.from(tableName).select('*')
    if (error) throw error
    return data || []
  } catch (error) {
    console.error('Load error from', tableName, error)
    return []
  }
}

// Filter out columns that don't exist in Supabase
const sanitizeDataForTable = (tableName: string, data: any[]): any[] => {
  if (!Array.isArray(data) || data.length === 0) return data;

  const tableColumns: Record<string, string[]> = {
    users: ['id', 'msnv', 'full_name', 'department', 'position', 'role', 'role_group', 'status', 'created_at', 'updated_at'],
  };

  const allowedColumns = tableColumns[tableName];
  if (!allowedColumns) return data;

  return data.map(item => {
    const sanitized: any = {};
    allowedColumns.forEach(col => {
      if (col in item) {
        sanitized[col] = item[col];
      }
    });
    return sanitized;
  });
};

export const syncDataToSupabase = async (tableName: string, data: any[]) => {
  if (!supabase) return false
  if (!data || data.length === 0) return true

  try {
    const sanitizedData = sanitizeDataForTable(tableName, data);

    if (tableName === 'users' && sanitizedData.length > 0) {
      console.log(`📤 Syncing ${tableName}:`, {
        count: sanitizedData.length,
        columns: Object.keys(sanitizedData[0]),
        sample: JSON.stringify(sanitizedData[0])
      });
    }

    let onConflictColumn = 'id';
    if (tableName === 'users') {
      onConflictColumn = 'msnv';
    }

    const { error } = await supabase.from(tableName).upsert(sanitizedData, {
      onConflict: onConflictColumn,
      ignoreDuplicates: false
    })
    if (error) throw error
    console.log(`✅ Synced ${sanitizedData.length} records to ${tableName}`);
    return true
  } catch (error: any) {
    if (error?.code === 'PGRST204') {
      return false;
    }

    if (tableName === 'users') {
      console.error(`❌ Sync error to ${tableName}:`, {
        status: error?.status,
        code: error?.code,
        message: error?.message,
        details: error?.details,
        hint: error?.hint,
        description: error?.description
      });
    }
    return false
  }
}

export default supabase