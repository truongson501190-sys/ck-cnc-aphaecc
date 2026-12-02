import { EmployeeManagement } from '@/components/categories/EmployeeManagement';
import HomeButton from '@/components/HomeButton';

export function EmployeesPage() {
  return (
    <div className="container mx-auto py-6">

      {/* HEADER */}
      <div className="app-page-header mb-6 flex items-center gap-4">

        <HomeButton />

        {/* TIÊU ĐỀ */}
        <div>
          <h1 className="text-3xl font-bold text-gray-900">
            Nhân viên
          </h1>

          <p className="text-gray-600 mt-1">
            Danh sách nhân sự vận hành, QC và bảo trì (master data).
          </p>
        </div>

      </div>

      <EmployeeManagement />

    </div>
  );
}