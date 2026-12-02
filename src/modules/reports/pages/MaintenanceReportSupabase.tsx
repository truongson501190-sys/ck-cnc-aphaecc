import React, { useEffect, useMemo, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import DialogHomeButton from '@/components/DialogHomeButton';
import HomeButton from '@/components/HomeButton';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Wrench, Calendar, AlertTriangle, Plus, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { deleteReport, listReportRows, upsertReportRows } from '@/api/reports';
import { usePermission } from '@/hooks/usePermission';

interface MaintenanceRecord {
  id: string;
  ngay: string;
  machine_name: string;
  equipment_code: string;
  technician: string;
  job_content: string;
  reason: string;
  corrective_action: string;
  replacement_parts: string;
  completion_time: string;
  post_maintenance_status: string;
  next_maintenance_schedule: string;
  notes_attachments: string;
  created_at: string;
}

const emptyForm = {
  ngay: new Date().toISOString().slice(0, 10),
  machine_name: '',
  equipment_code: '',
  technician: '',
  job_content: '',
  reason: '',
  corrective_action: '',
  replacement_parts: '',
  completion_time: '',
  post_maintenance_status: 'normal',
  next_maintenance_schedule: '',
  notes_attachments: '',
};

export default function MaintenanceReportSupabase() {
  const { canEdit } = usePermission();
  const canEditOrDelete = canEdit('nhat_ky_bao_tri');
  const [records, setRecords] = useState<MaintenanceRecord[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);

  const loadRecords = async () => {
    try {
      const data = await listReportRows('maintenance');
      setRecords(data.map((row) => ({
        id: String(row.id),
        ngay: String(row.ngay ?? ''),
        machine_name: String(row.machine_name ?? ''),
        equipment_code: String(row.equipment_code ?? ''),
        technician: String(row.technician ?? ''),
        job_content: String(row.job_content ?? ''),
        reason: String(row.reason ?? ''),
        corrective_action: String(row.corrective_action ?? ''),
        replacement_parts: String(row.replacement_parts ?? ''),
        completion_time: String(row.completion_time ?? ''),
        post_maintenance_status: String(row.post_maintenance_status ?? ''),
        next_maintenance_schedule: String(row.next_maintenance_schedule ?? ''),
        notes_attachments: String(row.notes_attachments ?? ''),
        created_at: String(row.created_at ?? ''),
      })));
    } catch (error) {
      console.error('Không thể tải nhật ký bảo trì:', error);
      toast.error(error instanceof Error ? error.message : 'Không thể tải nhật ký bảo trì');
    }
  };

  useEffect(() => { void loadRecords(); }, []);

  const filtered = useMemo(() => {
    const keyword = searchTerm.trim().toLowerCase();
    if (!keyword) return records;
    return records.filter((record) =>
      [record.machine_name, record.equipment_code, record.technician, record.job_content]
        .join(' ')
        .toLowerCase()
        .includes(keyword)
    );
  }, [records, searchTerm]);

  const saveRecord = async () => {
    if (!canEditOrDelete) {
      toast.error('Bạn không có quyền ghi nhật ký bảo trì');
      return;
    }
    if (!form.ngay || !form.machine_name.trim() || !form.job_content.trim()) {
      toast.error('Vui lòng nhập ngày, tên máy và nội dung công việc');
      return;
    }
    setIsSaving(true);
    try {
      const payload = {
        id: `maint-${Date.now()}`,
        ngay: form.ngay,
        machine_name: form.machine_name.trim(),
        equipment_code: form.equipment_code.trim(),
        technician: form.technician.trim(),
        job_content: form.job_content.trim(),
        reason: form.reason.trim(),
        corrective_action: form.corrective_action.trim(),
        replacement_parts: form.replacement_parts.trim(),
        completion_time: form.completion_time.trim(),
        post_maintenance_status: form.post_maintenance_status,
        next_maintenance_schedule: form.next_maintenance_schedule || null,
        notes_attachments: form.notes_attachments.trim(),
        status: 'approved',
      };
      await upsertReportRows('maintenance', [payload]);
      await loadRecords();
      setForm(emptyForm);
      setIsModalOpen(false);
      toast.success('Đã lưu nhật ký bảo trì');
    } catch (error) {
      console.error('Không thể lưu nhật ký bảo trì:', error);
      toast.error(error instanceof Error ? error.message : 'Không thể lưu nhật ký bảo trì');
    } finally {
      setIsSaving(false);
    }
  };

  const deleteRecord = async (id: string) => {
    if (!canEditOrDelete) {
      toast.error('Bạn không có quyền xóa nhật ký bảo trì');
      return;
    }
    if (!confirm('Xóa nhật ký bảo trì này?')) return;
    try {
      await deleteReport('maintenance', id);
      setRecords((current) => current.filter((record) => record.id !== id));
      toast.success('Đã xóa nhật ký bảo trì');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Không thể xóa nhật ký bảo trì');
    }
  };

  const thisMonthCount = records.filter((record) =>
    record.ngay?.startsWith(new Date().toISOString().slice(0, 7))
  ).length;
  const followUpCount = records.filter((record) => record.post_maintenance_status === 'follow_up').length;

  return (
    <div className="p-6 space-y-6">
      <div className="app-page-header flex items-center gap-3">
        <HomeButton />
        <h1 className="text-2xl font-bold flex-1">Nhật Ký Bảo Trì</h1>
        <Button onClick={() => setIsModalOpen(true)} disabled={!canEditOrDelete}>
          <Plus className="mr-2 h-4 w-4" /> Thêm nhật ký bảo trì
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          { title: 'Tổng báo cáo', value: records.length, icon: Wrench, color: 'text-orange-500' },
          { title: 'Tháng này', value: thisMonthCount, icon: Calendar, color: 'text-blue-500' },
          { title: 'Cần theo dõi', value: followUpCount, icon: AlertTriangle, color: 'text-yellow-500' },
        ].map((item) => (
          <Card key={item.title} className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">
            <CardContent className="flex items-center justify-between p-6">
              <div><p className="text-sm text-gray-500">{item.title}</p><h3 className="text-3xl font-bold">{item.value}</h3></div>
              <item.icon className={`h-8 w-8 ${item.color}`} />
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">
        <CardContent className="p-6">
          <div className="flex justify-between items-center mb-6">
            <h2 className="font-semibold text-lg">Danh sách báo cáo bảo trì</h2>
            <div className="relative">
              <Search className="absolute left-2 top-2.5 h-4 w-4 text-gray-400" />
              <Input value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="Tìm kiếm báo cáo..." className="pl-8 w-64 bg-white text-slate-900 placeholder:text-slate-500 border-slate-300 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-400 dark:border-slate-600" />
            </div>
          </div>
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-gray-400">
              <Wrench className="h-12 w-12 mb-2 opacity-20" />
              <p>Chưa có báo cáo bảo trì nào</p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Ngày</TableHead><TableHead>Tên máy</TableHead><TableHead>Nội dung</TableHead>
                  <TableHead>Người thực hiện</TableHead><TableHead>Tình trạng</TableHead><TableHead className="text-right">Thao tác</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((record) => (
                  <TableRow key={record.id}>
                    <TableCell>{record.ngay}</TableCell><TableCell>{record.machine_name}</TableCell><TableCell>{record.job_content}</TableCell>
                    <TableCell>{record.technician}</TableCell>
                    <TableCell>{record.post_maintenance_status === 'follow_up' ? 'Cần theo dõi' : 'Hoạt động bình thường'}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="icon" disabled={!canEditOrDelete} onClick={() => void deleteRecord(record.id)}>
                        <Trash2 className="h-4 w-4 text-red-500" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={isModalOpen} onOpenChange={setIsModalOpen}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto bg-white text-slate-900 border-slate-200 dark:bg-slate-900 dark:text-slate-100 dark:border-slate-700">
          <div className="mb-3 flex justify-end"><DialogHomeButton /></div>
          <DialogHeader><DialogTitle>Thêm báo cáo bảo trì mới</DialogTitle></DialogHeader>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 py-4">
            <div><Label>Ngày *</Label><Input type="date" value={form.ngay} onChange={(event) => setForm({ ...form, ngay: event.target.value })} /></div>
            <div><Label>Tên máy *</Label><Input value={form.machine_name} onChange={(event) => setForm({ ...form, machine_name: event.target.value })} /></div>
            <div><Label>Mã thiết bị</Label><Input value={form.equipment_code} onChange={(event) => setForm({ ...form, equipment_code: event.target.value })} /></div>
            <div><Label>Người thực hiện</Label><Input value={form.technician} onChange={(event) => setForm({ ...form, technician: event.target.value })} /></div>
            <div className="md:col-span-2"><Label>Nội dung công việc *</Label><Textarea value={form.job_content} onChange={(event) => setForm({ ...form, job_content: event.target.value })} /></div>
            <div><Label>Lý do</Label><Textarea value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} /></div>
            <div><Label>Phương pháp khắc phục</Label><Textarea value={form.corrective_action} onChange={(event) => setForm({ ...form, corrective_action: event.target.value })} /></div>
            <div><Label>Vật tư thay thế</Label><Input value={form.replacement_parts} onChange={(event) => setForm({ ...form, replacement_parts: event.target.value })} /></div>
            <div><Label>Thời gian hoàn thành</Label><Input value={form.completion_time} onChange={(event) => setForm({ ...form, completion_time: event.target.value })} /></div>
            <div><Label>Tình trạng sau bảo trì</Label>
              <Select value={form.post_maintenance_status} onValueChange={(value) => setForm({ ...form, post_maintenance_status: value })}>
                <SelectTrigger className="bg-white text-slate-900 border-slate-300 dark:bg-slate-800 dark:text-slate-100 dark:border-slate-600"><SelectValue /></SelectTrigger>
                <SelectContent className="bg-white text-slate-900 dark:bg-slate-800 dark:text-slate-100">
                  <SelectItem value="normal">Hoạt động bình thường</SelectItem>
                  <SelectItem value="follow_up">Cần theo dõi</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div><Label>Lịch bảo trì tiếp theo</Label><Input type="date" value={form.next_maintenance_schedule} onChange={(event) => setForm({ ...form, next_maintenance_schedule: event.target.value })} /></div>
            <div className="md:col-span-2"><Label>Ghi chú</Label><Textarea value={form.notes_attachments} onChange={(event) => setForm({ ...form, notes_attachments: event.target.value })} /></div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setIsModalOpen(false)}>Hủy</Button>
            <Button disabled={isSaving} onClick={() => void saveRecord()}>{isSaving ? 'Đang lưu...' : 'Lưu báo cáo'}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
