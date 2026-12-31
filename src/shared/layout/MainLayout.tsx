import { useState } from 'react';
import { Outlet, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import {
  DEFAULT_SIDEBAR_WIDTH,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  Sidebar,
} from '@/components/Sidebar';

export const MainLayout = () => {
  const { isAuthenticated } = useAuth();
  const isDashboardPage = useLocation().pathname === '/';
  
  // Quản lý trạng thái đóng/mở Sidebar tập trung tại Layout
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(true);
  const [sidebarWidth, setSidebarWidth] = useState<number>(DEFAULT_SIDEBAR_WIDTH);
  const [isSidebarResizing, setIsSidebarResizing] = useState(false);

  const handleSidebarWidthChange = (width: number) => {
    setSidebarWidth(Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, width)));
  };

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
        <source src="/assets/app-waterfall-background-optimized.webm" type="video/webm" />
      </video>
      <div className="app-waterfall-overlay" aria-hidden="true" />
      <div className="app-waterfall-content flex h-screen w-full overflow-hidden">
        <div
          style={{ width: isSidebarOpen ? sidebarWidth : 0 }}
          className={`relative z-20 flex-shrink-0 border-r border-slate-200/70 bg-transparent shadow-sm ${
            isSidebarResizing ? 'transition-none' : 'transition-all duration-300 ease-in-out'
          } ${isSidebarOpen ? '' : 'border-none'}`}
        >
          <Sidebar
            isOpen={isSidebarOpen}
            setIsOpen={setIsSidebarOpen}
            width={sidebarWidth}
            onWidthChange={handleSidebarWidthChange}
            onResizeStateChange={setIsSidebarResizing}
          />
        </div>

        <main className={`relative z-10 flex-1 transition-all duration-300 ease-in-out ${isDashboardPage ? 'h-full overflow-hidden p-1' : 'overflow-y-auto p-6'}`}>
          <Outlet />
        </main>
      </div>
    </div>
  );
};