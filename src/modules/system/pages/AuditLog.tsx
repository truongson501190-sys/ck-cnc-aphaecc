import { useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import HomeButton from '@/components/HomeButton';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { toast } from 'sonner';
import { AuditLogEntry } from '@/types/system';
import { usePermission } from '@/hooks/usePermission';
import { getSupabase } from '@/supabase';

const actionLabels: Record<AuditLogEntry['action'], string> = {
  login: 'Login',
  logout: 'Logout',
  add: 'Thêm',
  edit: 'Sửa',
  delete: 'Xóa',
  approve: 'Duyệt phiếu',
};

const actionBadges: Record<AuditLogEntry['action'], 'default' | 'secondary' | 'destructive' | 'outline'> = {
  login: 'secondary',
  logout: 'outline',
  add: 'default',
  edit: 'default',
  delete: 'destructive',
  approve: 'secondary',
};

function getUserOptions(logs: AuditLogEntry[]) {
  return Array.from(new Set(logs.map((log) => log.user))).sort();
}

export default function AuditLog() {
  const { canView: permCanView } = usePermission();
  const canView = permCanView('audit_log');
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [search, setSearch] = useState('');
  const [userFilter, setUserFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  useEffect(() => {
    const client = getSupabase();
    if (!client) {
      setLogs([]);
      return;
    }
    void client
      .from('audit_logs')
      .select('id, occurred_at, user_id, action, table_name, record_id')
      .order('occurred_at', { ascending: false })
      .limit(500)
      .then(({ data, error }: {
        data: Array<{ id: string; occurred_at: string; user_id: string | null; action: string; table_name: string; record_id: string | null }> | null;
        error: { message: string } | null;
      }) => {
        if (error) {
          console.error('Không thể tải nhật ký audit:', error);
          toast.error(error.message);
          setLogs([]);
          return;
        }
        setLogs((data || []).map((row: any) => ({
          id: row.id,
          user: row.user_id || 'system',
          action: row.action === 'INSERT' ? 'add' : row.action === 'DELETE' ? 'delete' : 'edit',
          module: row.table_name,
          resource: row.record_id || row.table_name,
          ipAddress: '',
          createdAt: row.occurred_at,
        })));
      });
  }, []);

  const filteredLogs = useMemo(() => {
    return logs.filter((log) => {
      if (userFilter !== 'all' && log.user !== userFilter) return false;
      if (dateFrom && log.createdAt < dateFrom) return false;
      if (dateTo && log.createdAt > `${dateTo}T23:59:59`) return false;
      if (!search) return true;
      const query = search.toLowerCase();
      return (
        log.user.toLowerCase().includes(query) ||
        log.module.toLowerCase().includes(query) ||
        log.resource?.toLowerCase().includes(query) ||
        actionLabels[log.action].toLowerCase().includes(query) ||
        log.ipAddress.toLowerCase().includes(query)
      );
    });
  }, [logs, userFilter, dateFrom, dateTo, search]);

  const pageCount = Math.max(1, Math.ceil(filteredLogs.length / pageSize));
  const currentPageLogs = filteredLogs.slice((page - 1) * pageSize, page * pageSize);

  const userOptions = useMemo(() => getUserOptions(logs), [logs]);

  const handleResetFilters = () => {
    setSearch('');
    setUserFilter('all');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };


  return (
    <div className="min-h-screen bg-slate-50 p-4 md:p-6 dark:bg-slate-950">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-3xl font-semibold text-slate-900 dark:text-slate-100">Audit Log</h1>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Theo dõi các thao tác người dùng: login, logout, thêm, sửa, xóa, duyệt phiếu.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <HomeButton />
            <Button variant="outline" onClick={handleResetFilters}>Reset bộ lọc</Button>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Lọc audit</CardTitle>
            <CardDescription>Search, lọc user và lọc theo khoảng thời gian.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
              <div>
                <Label htmlFor="search">Tìm kiếm</Label>
                <Input
                  id="search"
                  placeholder="User, module, hành động hoặc IP"
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                />
              </div>
              <div>
                <Label htmlFor="userFilter">User</Label>
                <Select value={userFilter} onValueChange={(value) => { setUserFilter(value); setPage(1); }}>
                  <SelectTrigger>
                    <SelectValue placeholder="Tất cả" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Tất cả</SelectItem>
                    {userOptions.map((user) => (
                      <SelectItem key={user} value={user}>{user}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="dateFrom">Từ ngày</Label>
                <Input id="dateFrom" type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} />
              </div>
              <div>
                <Label htmlFor="dateTo">Đến ngày</Label>
                <Input id="dateTo" type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>Danh sách log</CardTitle>
                <CardDescription>{filteredLogs.length} bản ghi tìm thấy</CardDescription>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="text-sm text-slate-500 dark:text-slate-400">Trang {page} / {pageCount}</div>
                <Select value={String(pageSize)} onValueChange={(value) => { setPageSize(Number(value)); setPage(1); }}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[10, 20, 50].map((size) => (
                      <SelectItem key={size} value={String(size)}>{size} / trang</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>User</TableHead>
                    <TableHead>Hành động</TableHead>
                    <TableHead>Module</TableHead>
                    <TableHead>Tài nguyên</TableHead>
                    <TableHead>IP</TableHead>
                    <TableHead>Thời gian</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {currentPageLogs.length > 0 ? (
                    currentPageLogs.map((log) => (
                      <TableRow key={log.id}>
                        <TableCell className="font-medium text-slate-900 dark:text-slate-100">{log.user}</TableCell>
                        <TableCell>
                          <Badge variant={actionBadges[log.action]}>{actionLabels[log.action]}</Badge>
                        </TableCell>
                        <TableCell>{log.module}</TableCell>
                        <TableCell>{log.resource || '—'}</TableCell>
                        <TableCell>{log.ipAddress}</TableCell>
                        <TableCell>{new Date(log.createdAt).toLocaleString()}</TableCell>
                      </TableRow>
                    ))
                  ) : (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center text-sm text-slate-500">
                        Không có dữ liệu phù hợp với bộ lọc.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>

            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-sm text-slate-600 dark:text-slate-400">
                Tổng cộng {filteredLogs.length} bản ghi
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" disabled={page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>
                  Trước
                </Button>
                <Button variant="outline" disabled={page >= pageCount} onClick={() => setPage((current) => Math.min(pageCount, current + 1))}>
                  Sau
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
