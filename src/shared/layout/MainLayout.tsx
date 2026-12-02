import { useState } from 'react';
import { Outlet, Navigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { Sidebar } from '@/components/Sidebar';

export const MainLayout = () => {
  const { isAuthenticated } = useAuth();
  
  // Quản lý trạng thái đóng/mở Sidebar tập trung tại Layout
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(true);

  // Redirect to login if not authenticated
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  return (
    <div className="app-waterfall-shell">
      <video
        className="app-waterfall-background"
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        aria-hidden="true"
        onError={() => console.error('Unable to load the local app background video.')}
      >
        <source src="/assets/app-waterfall-background.mp4" type="video/mp4" />
      </video>
      <div className="app-waterfall-overlay" aria-hidden="true" />
      <div className="app-waterfall-content flex h-screen w-full overflow-hidden">
        <div
          className={`relative z-20 flex-shrink-0 border-r border-slate-200/70 bg-transparent shadow-sm transition-all duration-300 ease-in-out ${
            isSidebarOpen ? 'w-64' : 'w-0 border-none'
          }`}
        >
          <Sidebar isOpen={isSidebarOpen} setIsOpen={setIsSidebarOpen} />
        </div>

        <main className="relative z-10 flex-1 overflow-y-auto p-6 transition-all duration-300 ease-in-out">
          <Outlet />
        </main>
      </div>
    </div>
  );
};