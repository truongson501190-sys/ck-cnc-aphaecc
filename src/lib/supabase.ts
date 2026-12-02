// src/lib/supabase.ts
// Re-export singleton from src/supabase.ts to avoid multiple GoTrueClient instances.
export { default, supabase, getSupabase, hasSupabaseConfig, loadDataFromSupabase, syncDataToSupabase } from '@/supabase';