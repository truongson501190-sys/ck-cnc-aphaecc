import { ProjectManagement } from '@/components/categories/ProjectManagement';
import HomeButton from '@/components/HomeButton';

export function ProjectsPage() {
  return (
    <div className="container mx-auto py-6">
      <div className="app-page-header mb-6 flex items-center gap-4">
        <HomeButton />
        
        <div>
          <h1 className="text-3xl font-bold text-gray-900">Dự án</h1>
          <p className="text-gray-600 mt-1">Danh mục dự án, đơn hàng và khách hàng (master data).</p>
        </div>
      </div>
      <ProjectManagement />
    </div>
  );
}