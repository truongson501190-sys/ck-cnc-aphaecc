import { useRef, useState } from 'react';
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
  const primaryVideoRef = useRef<HTMLVideoElement>(null);
  const secondaryVideoRef = useRef<HTMLVideoElement>(null);
  
  // Quản lý trạng thái đóng/mở Sidebar tập trung tại Layout
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(true);
  const [sidebarWidth, setSidebarWidth] = useState<number>(DEFAULT_SIDEBAR_WIDTH);
  const [isSidebarResizing, setIsSidebarResizing] = useState(false);

  const handleSidebarWidthChange = (width: number) => {
    setSidebarWidth(Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, width)));
  };

  const handlePrimaryTimeUpdate = () => {
    const video = primaryVideoRef.current;
    if (!video || !Number.isFinite(video.duration)) return;

    if (video.duration - video.currentTime <= 1.2) {
      const secondary = secondaryVideoRef.current;
      if (secondary) {
        if (secondary.paused) {
          secondary.currentTime = 0;
          void secondary.play().catch(() => undefined);
        }
        secondary.classList.add('is-active');
        video.classList.remove('is-active');
      }
    }
  };

  const handleSecondaryTimeUpdate = () => {
    const video = secondaryVideoRef.current;
    if (!video || !Number.isFinite(video.duration)) return;

    if (video.duration - video.currentTime <= 1.2) {
      const primary = primaryVideoRef.current;
      if (primary) {
        if (primary.paused) {
          primary.currentTime = 0;
          void primary.play().catch(() => undefined);
        }
        primary.classList.add('is-active');
        video.classList.remove('is-active');
      }
    }
  };

  const restartAtEnd = (video: HTMLVideoElement) => {
    video.currentTime = 0;
    void video.play().catch(() => undefined);
  };

  // Redirect to login if not authenticated
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  return (
    <div className="app-waterfall-shell">
      <video
        ref={primaryVideoRef}
        className="app-waterfall-background is-active"
        autoPlay
        muted
        playsInline
        preload="auto"
        aria-hidden="true"
        onTimeUpdate={handlePrimaryTimeUpdate}
        onEnded={(event) => restartAtEnd(event.currentTarget)}
        onError={() => console.error('Unable to load the local app background video.')}
      >
        <source src="/assets/app-waterfall-background.mp4" type="video/mp4" />
        <source src="/assets/app-waterfall-background-optimized.webm" type="video/webm" />
      </video>
      <video
        ref={secondaryVideoRef}
        className="app-waterfall-background app-waterfall-background-secondary"
        muted
        playsInline
        preload="auto"
        aria-hidden="true"
        onTimeUpdate={handleSecondaryTimeUpdate}
        onEnded={(event) => restartAtEnd(event.currentTarget)}
        onError={() => console.error('Unable to load the secondary app background video.')}
      >
        <source src="/assets/app-waterfall-background.mp4" type="video/mp4" />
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