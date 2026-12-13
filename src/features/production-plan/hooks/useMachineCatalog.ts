import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';

import { getSupabase } from '@/lib/supabase';
import {
  syncMachineCatalog,
  type MachineCategory,
  type MachineMasterItem,
} from '@/features/production-plan/domain/machineCatalog';

export const machineCatalogQueryKey = ['machine-catalog', 'list'] as const;

const VALID_CATEGORIES: MachineCategory[] = ['large', 'small', 'portable', 'other'];

interface MachineCatalogRow {
  ma_may: string | null;
  ten_may: string | null;
  category: string | null;
  aliases: string[] | null;
  status: string | null;
}

function toCategory(value: unknown): MachineCategory {
  const candidate = String(value ?? '') as MachineCategory;
  return VALID_CATEGORIES.includes(candidate) ? candidate : 'small';
}

async function fetchMachineCatalog(): Promise<MachineMasterItem[]> {
  const client = getSupabase();
  if (!client) return [];

  const { data, error } = await client
    .from('machines')
    .select('ma_may, ten_may, category, aliases, status')
    .order('ten_may', { ascending: true });

  if (error) throw error;

  return ((data ?? []) as MachineCatalogRow[])
    .filter((row) => (row.status ?? 'active') === 'active')
    .filter((row) => Boolean(row.ten_may && String(row.ten_may).trim()))
    .map((row) => ({
      name: String(row.ten_may),
      category: toCategory(row.category),
      aliases: Array.isArray(row.aliases)
        ? row.aliases.filter((alias): alias is string => Boolean(alias && String(alias).trim()))
        : undefined,
    }));
}

/**
 * Fetch danh mục máy từ bảng `machines` và đồng bộ vào Map tra cứu đồng bộ
 * (syncMachineCatalog) để getMachineCategory/normalizeMachineName không cần async.
 */
export function useMachineCatalog(): MachineMasterItem[] {
  const { data } = useQuery({
    queryKey: machineCatalogQueryKey,
    queryFn: fetchMachineCatalog,
    staleTime: 5 * 60 * 1000,
  });

  const machines = useMemo(() => data ?? [], [data]);

  // Cập nhật Map đồng bộ mỗi khi danh mục máy thay đổi (kể cả khi lấy từ cache).
  useEffect(() => {
    if (data) syncMachineCatalog(data);
  }, [data]);

  return machines;
}
