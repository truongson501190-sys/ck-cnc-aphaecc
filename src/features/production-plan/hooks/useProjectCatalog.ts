import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';

import { getSupabase } from '@/lib/supabase';

/** Một dòng danh mục dự án (màn "Danh sách dự án hiện hành" — bảng `projects`). */
export interface ProjectMasterItem {
  code: string; // Mã Dự Án (maDuAn / ma_du_an)
  name: string; // Tên Dự Án (tenDuAn / ten_du_an)
}

export const projectCatalogQueryKey = ['project-catalog', 'list'] as const;

interface ProjectRow {
  maDuAn?: string | null;
  tenDuAn?: string | null;
  ma_du_an?: string | null;
  ten_du_an?: string | null;
}

function firstNonEmpty(...values: Array<string | null | undefined>): string {
  for (const value of values) {
    if (value && String(value).trim()) return String(value).trim();
  }
  return '';
}

async function fetchProjectCatalog(): Promise<ProjectMasterItem[]> {
  const client = getSupabase();
  if (!client) return [];

  // Cùng nguồn với ProjectManagement: bảng `projects`, sắp xếp mới nhất trước.
  const { data, error } = await client
    .from('projects')
    .select('*')
    .order('createdAt', { ascending: false });

  if (error) throw error;

  return ((data ?? []) as ProjectRow[])
    .map((row) => ({
      // DB có cả cột camelCase và snake_case (đồng bộ bằng trigger) → đọc dự phòng cả hai.
      code: firstNonEmpty(row.maDuAn, row.ma_du_an),
      name: firstNonEmpty(row.tenDuAn, row.ten_du_an),
    }))
    .filter((item) => Boolean(item.code || item.name));
}

/**
 * Fetch danh mục dự án từ bảng `projects` để dùng cho combobox Job No / Project.
 * Rỗng hoặc lỗi → trả mảng rỗng để form vẫn cho nhập tay bình thường.
 */
export function useProjectCatalog(): ProjectMasterItem[] {
  const { data } = useQuery({
    queryKey: projectCatalogQueryKey,
    queryFn: fetchProjectCatalog,
    staleTime: 5 * 60 * 1000,
  });

  return useMemo(() => data ?? [], [data]);
}
