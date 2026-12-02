import React, { useState, useEffect } from 'react';
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Search, Check, X, Eye, FileText, CheckSquare, XSquare } from "lucide-react";
import { toast } from 'sonner';
import { getSupabase } from '@/supabase';
import { mapReportFromDb } from '@/lib/reportSyncMapping';
import HomeButton from '@/components/HomeButton';

// Định nghĩa cấu trúc dữ liệu Nhật ký Sản xuất chuẩn kết nối trực tiếp
interface ProductionLog {
  id: string;
  ngay: string;
  maDuAn: string;
  tenDuAn: string;
  tenDao: string;
  donVi: string;
  nguoiThucHien: string;
  tinhTrang: string;
  status: 'pending' | 'approved' | 'rejected';
}

export function PendingApprovalList() {
  const [productionLogs, setProductionLogs] = useState<ProductionLog[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  const [selectAll, setSelectAll] = useState(false);

  const loadApprovalLogs = async () => {
    const client = getSupabase();
    if (!client) {
      toast.error('Supabase chưa được cấu hình');
      setProductionLogs([]);
      return;
    }

    try {
      const { data, error } = await client
        .from('production_reports')
        .select('*')
        .order('ngay_thang', { ascending: false });
      if (error) throw error;

      const rows = (data || []).map((row: Record<string, unknown>) =>
        mapReportFromDb('production_reports', row)
      );
      setProductionLogs(rows.map((row: any) => ({
        id: row.id,
        ngay: row.ngayThang || '',
        maDuAn: row.duAn || '',
        tenDuAn: row.khach_hang || '',
        tenDao: row.tenChiTiet || '',
        donVi: row.nguyenCongSo || '',
        nguoiThucHien: row.nguoiVanHanh || '',
        tinhTrang: '',
        status: row.status || 'pending',
      })));
    } catch (error) {
      console.error('Lỗi khi tải danh sách chờ duyệt:', error);
      toast.error(error instanceof Error ? error.message : 'Không thể tải danh sách chờ duyệt');
    }
  };

  // Lấy dữ liệu khi vào trang VÀ lắng nghe sự kiện thay đổi dữ liệu theo thời gian thực
  useEffect(() => {
    loadApprovalLogs();

    const handleStorageUpdate = () => {
      loadApprovalLogs();
    };

    window.addEventListener('storage', handleStorageUpdate);
    window.addEventListener('app-data-synced', handleStorageUpdate);

    return () => {
      window.removeEventListener('storage', handleStorageUpdate);
      window.removeEventListener('app-data-synced', handleStorageUpdate);
    };
  }, []);

  // Hàm xử lý Cập nhật trạng thái và đẩy dữ liệu sau khi duyệt
  const updateLogStatus = async (id: string, newStatus: 'approved' | 'rejected') => {
    const client = getSupabase();
    if (!client) {
      toast.error('Supabase chưa được cấu hình');
      return;
    }

    try {
      const { error } = await client
        .from('production_reports')
        .update({ status: newStatus, updatedAt: new Date().toISOString() })
        .eq('id', id);
      if (error) throw error;
      await loadApprovalLogs();
      toast.success(newStatus === 'approved' ? 'Đã phê duyệt nhật ký dự án!' : 'Đã từ chối nhật ký sản xuất.');
    } catch (error) {
      console.error('Lỗi khi cập nhật trạng thái:', error);
      toast.error(error instanceof Error ? error.message : 'Không thể cập nhật trạng thái');
    }
  };

  // ======================
  // DUYỆT TẤT CẢ
  // ======================
  
  const updateAllStatus = async (newStatus: 'approved' | 'rejected') => {
    // Nếu có chọn item cụ thể thì chỉ duyệt những item được chọn
    const targetIds = selectedItems.size > 0 ? selectedItems : new Set(pendingItems.map(item => item.id));
    
    if (targetIds.size === 0) {
      toast.warning('Không có nhật ký nào để xử lý');
      return;
    }

    const confirmMessage = newStatus === 'approved' 
      ? `Bạn có chắc muốn duyệt tất cả ${targetIds.size} nhật ký?` 
      : `Bạn có chắc muốn từ chối tất cả ${targetIds.size} nhật ký?`;
    
    if (window.confirm(confirmMessage)) {
      const client = getSupabase();
      if (!client) {
        toast.error('Supabase chưa được cấu hình');
        return;
      }

      const ids = Array.from(targetIds);
      try {
        const { error } = await client
          .from('production_reports')
          .update({ status: newStatus, updatedAt: new Date().toISOString() })
          .in('id', ids);
        if (error) throw error;
        await loadApprovalLogs();
        setSelectedItems(new Set());
        setSelectAll(false);
        toast.success(newStatus === 'approved'
          ? `Đã duyệt thành công ${ids.length} nhật ký!`
          : `Đã từ chối ${ids.length} nhật ký.`);
      } catch (error) {
        console.error('Lỗi khi cập nhật hàng loạt:', error);
        toast.error(error instanceof Error ? error.message : 'Không thể cập nhật hàng loạt');
      }
    }
  };

  // ======================
  // XỬ LÝ CHECKBOX
  // ======================
  
  const toggleSelectItem = (id: string) => {
    const newSelected = new Set(selectedItems);
    if (newSelected.has(id)) {
      newSelected.delete(id);
    } else {
      newSelected.add(id);
    }
    setSelectedItems(newSelected);
    setSelectAll(false);
  };

  const toggleSelectAll = () => {
    if (selectAll) {
      setSelectedItems(new Set());
    } else {
      setSelectedItems(new Set(pendingItems.map(item => item.id)));
    }
    setSelectAll(!selectAll);
  };

  // Lọc danh sách: CHỈ HIỂN THỊ những nhật ký sản xuất đang "Chờ duyệt" (pending)
  const pendingItems = productionLogs.filter(log => {
    const matchesStatus = log.status === 'pending';
    const matchesSearch = 
      log.maDuAn.toLowerCase().includes(searchTerm.toLowerCase()) ||
      log.tenDuAn.toLowerCase().includes(searchTerm.toLowerCase()) ||
      log.nguoiThucHien.toLowerCase().includes(searchTerm.toLowerCase());
    return matchesStatus && matchesSearch;
  });

  return (
    <div className="p-6 space-y-6">
      {/* Tiêu đề trang */}
      <div className="app-page-header flex justify-between items-start">
        <div className="flex items-center gap-4">
          <HomeButton />

          <div>
            <h1 className="text-2xl font-bold text-gray-900">Phê Duyệt Nhật Ký Sản Xuất</h1>
            <p className="text-sm text-gray-500">Hệ thống xét duyệt trực tiếp từ xưởng gia công</p>
          </div>
        </div>
        
        <Badge className="bg-amber-100 text-amber-800 text-sm px-3 py-1.5 font-medium hover:bg-amber-100 border-none">
          {pendingItems.length} Nhật ký chờ xử lý
        </Badge>
      </div>

      {/* Bảng danh sách kết nối dữ liệu */}
      <Card>
        <CardContent className="p-6">
          {/* Thanh tìm kiếm và nút duyệt tất cả */}
          <div className="flex justify-between items-center mb-6 flex-wrap gap-3">
            <h2 className="font-semibold text-lg text-gray-800">Danh Sách Nhật Ký Sản Xuất Chờ Duyệt</h2>
            
            <div className="flex gap-3">
              <div className="relative">
                <Search className="absolute left-2 top-2.5 h-4 w-4 text-gray-400" />
                <Input 
                  placeholder="Tìm mã dự án, tên dự án, người làm..." 
                  className="pl-8 w-80" 
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>
            </div>
          </div>

          {/* NÚT DUYỆT TẤT CẢ - THÊM MỚI */}
          {pendingItems.length > 0 && (
            <div className="flex gap-3 mb-4 pb-4 border-b">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={selectAll}
                  onChange={toggleSelectAll}
                  className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                />
                <span className="text-sm text-gray-600">
                  Chọn tất cả ({pendingItems.length})
                </span>
                {selectedItems.size > 0 && (
                  <span className="text-xs text-blue-600 ml-2">
                    Đã chọn {selectedItems.size}
                  </span>
                )}
              </div>
              
              <div className="flex gap-2 ml-auto">
                <Button 
                  size="sm" 
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                  onClick={() => updateAllStatus('approved')}
                  disabled={pendingItems.length === 0}
                >
                  <CheckSquare className="h-4 w-4 mr-2" />
                  Duyệt tất cả {selectedItems.size > 0 ? `(${selectedItems.size})` : ''}
                </Button>
                
                <Button 
                  size="sm" 
                  variant="destructive"
                  onClick={() => updateAllStatus('rejected')}
                  disabled={pendingItems.length === 0}
                >
                  <XSquare className="h-4 w-4 mr-2" />
                  Từ chối tất cả {selectedItems.size > 0 ? `(${selectedItems.size})` : ''}
                </Button>
              </div>
            </div>
          )}

          {/* Kiểm tra nếu trống */}
          {pendingItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-gray-400">
              <FileText className="h-12 w-12 mb-2 opacity-20" />
              <p className="font-medium">Không có nhật ký sản xuất nào đang chờ duyệt.</p>
              <p className="text-xs text-gray-400 mt-1">Dữ liệu từ biểu mẫu gá phôi, gia công sau khi nhập sẽ xuất hiện tại đây.</p>
            </div>
          ) : (
            /* Bảng hiển thị dữ liệu kết nối */
            <div className="overflow-x-auto border rounded-lg">
              <table className="w-full text-sm text-left text-gray-500">
                <thead className="text-xs text-gray-700 uppercase bg-gray-50 border-b">
                  <tr>
                    <th className="px-6 py-3 w-10">
                      <input
                        type="checkbox"
                        checked={selectAll}
                        onChange={toggleSelectAll}
                        className="w-4 h-4 rounded border-gray-300"
                      />
                    </th>
                    <th className="px-6 py-3">Ngày làm</th>
                    <th className="px-6 py-3">Mã & Tên Dự Án</th>
                    <th className="px-6 py-3">Thông số Dao</th>
                    <th className="px-6 py-3">Người đứng máy</th>
                    <th className="px-6 py-3">Nội dung / Tình trạng</th>
                    <th className="px-6 py-3 text-right">Xét duyệt nhanh</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingItems.map((log) => (
                    <tr key={log.id} className="bg-white border-b hover:bg-gray-50">
                      <td className="px-6 py-4">
                        <input
                          type="checkbox"
                          checked={selectedItems.has(log.id)}
                          onChange={() => toggleSelectItem(log.id)}
                          className="w-4 h-4 rounded border-gray-300"
                        />
                      </td>
                      <td className="px-6 py-4 font-medium text-gray-900">{log.ngay}</td>
                      <td className="px-6 py-4">
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-blue-100 text-blue-800 mb-1">
                          {log.maDuAn}
                        </span>
                        <div className="font-semibold text-gray-800">{log.tenDuAn}</div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="text-gray-900 font-medium">{log.tenDao}</div>
                        <div className="text-xs text-gray-400">ĐVT: {log.donVi}</div>
                      </td>
                      <td className="px-6 py-4 font-medium text-gray-700">{log.nguoiThucHien}</td>
                      <td className="px-6 py-4">
                        <div className="text-xs text-gray-600 max-w-xs line-clamp-2" title={log.tinhTrang}>
                          {log.tinhTrang}
                        </div>
                      </td>
                      <td className="px-6 py-4 text-right space-x-2 whitespace-nowrap">
                        <Button size="sm" variant="outline" title="Xem chi tiết toàn bộ lệnh sản xuất">
                          <Eye className="h-4 w-4" />
                        </Button>
                        <Button 
                          size="sm" 
                          className="bg-emerald-600 hover:bg-emerald-700 text-white font-medium"
                          onClick={() => updateLogStatus(log.id, 'approved')}
                        >
                          <Check className="h-4 w-4 mr-1" /> Duyệt
                        </Button>
                        <Button 
                          size="sm" 
                          variant="destructive"
                          onClick={() => updateLogStatus(log.id, 'rejected')}
                        >
                          <X className="h-4 w-4 mr-1" /> Từ chối
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}