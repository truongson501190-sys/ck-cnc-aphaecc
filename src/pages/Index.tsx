// src/pages/Index.tsx
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { DailyNews } from '@/components/DailyNews';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Activity,
  ArrowRightLeft,
  BarChart2,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Cpu,
  Database,
  DollarSign,
  Drill,
  Droplets,
  FileWarning,
  FileText,
  FolderTree,
  Gauge,
  Factory,
  HardDrive,
  Hourglass,
  LayoutDashboard,
  Layers,
  ListChecks,
  MapPin,
  Microscope,
  NotebookPen,
  Package,
  PackageOpen,
  Settings,
  ShieldCheck,
  Menu,
  X,
  Search,
  Star,
  ChevronUp,
  ChevronDown,
  Moon,
  Sun,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useToast } from '@/hooks/use-toast';
import { ERP_ROUTE } from '@/modules/erp/routes';

const FEATURE_GROUPS = {
  manufacturing: {
    label: 'Sản xuất',
    icon: Factory,
    color: 'orange',
    bgLight: 'bg-orange-50',
    borderLight: 'border-orange-200',
    textLight: 'text-orange-700',
    textDark: 'dark:text-orange-300',
    buttonBg: 'bg-orange-700',
    buttonHover: 'hover:bg-orange-800',
    features: [
      { key: 'ke_hoach_san_xuat', label: 'Kế hoạch sản xuất', route: ERP_ROUTE.manufacturing.plan },
      { key: 'nhat_ky_gia_cong', label: 'Nhật ký gia công', route: ERP_ROUTE.manufacturing.machiningLog },
      { key: 'nhat_ky_qc', label: 'Nhật ký QC', route: ERP_ROUTE.manufacturing.qcLog },
      { key: 'nhat_ky_bao_tri', label: 'Nhật ký bảo trì', route: ERP_ROUTE.manufacturing.maintenanceLog },
      { key: 'theo_doi_tien_do', label: 'Theo dõi tiến độ', route: ERP_ROUTE.manufacturing.progress },
    ]
  },
  warehouse: {
    label: 'Kho bãi',
    icon: Package,
    color: 'green',
    bgLight: 'bg-green-50',
    borderLight: 'border-green-200',
    textLight: 'text-green-700',
    textDark: 'dark:text-green-300',
    buttonBg: 'bg-green-700',
    buttonHover: 'hover:bg-green-800',
    features: [
      { key: 'nhap_kho', label: 'Nhập kho', route: ERP_ROUTE.warehouse.import },
      { key: 'xuat_kho', label: 'Xuất kho', route: ERP_ROUTE.warehouse.export },
      { key: 'chuyen_kho', label: 'Chuyển kho', route: ERP_ROUTE.warehouse.transfer },
      { key: 'xuat_dau', label: 'Xuất Vật Tư Tiêu Hao', route: ERP_ROUTE.warehouse.oil },
      { key: 'kiem_ke_kho', label: 'Kiểm kê kho', route: ERP_ROUTE.warehouse.inventoryCount },
      { key: 'ton_kho', label: 'Tồn kho', route: ERP_ROUTE.reports.inventory },
      { key: 'gia_tri_ton_kho', label: 'Giá trị tồn kho', route: ERP_ROUTE.reports.valuation },
      { key: 'the_kho', label: 'Thẻ kho', route: ERP_ROUTE.warehouse.stockCard },
      { key: 'lich_su_giao_dich', label: 'Lịch sử giao dịch', route: ERP_ROUTE.warehouse.transactionHistory },
    ]
  },
  reports: {
    label: 'Báo cáo',
    icon: LayoutDashboard,
    color: 'indigo',
    bgLight: 'bg-indigo-50',
    borderLight: 'border-indigo-200',
    textLight: 'text-indigo-700',
    textDark: 'dark:text-indigo-300',
    buttonBg: 'bg-indigo-700',
    buttonHover: 'hover:bg-indigo-800',
    features: [
      { key: 'dashboard_tong_hop', label: 'Dashboard tổng hợp', route: ERP_ROUTE.reports.summary },
      { key: 'bao_cao_kho', label: 'Báo cáo kho', route: ERP_ROUTE.reports.warehouse },
      { key: 'bao_cao_gia_cong', label: 'Báo cáo gia công', route: ERP_ROUTE.reports.machining.production },
      { key: 'bao_cao_qc', label: 'Báo cáo QC', route: ERP_ROUTE.reports.qc },
      { key: 'bao_cao_bao_tri', label: 'Báo cáo bảo trì', route: ERP_ROUTE.reports.maintenance },
      { key: 'hieu_suat_may', label: 'Hiệu suất máy', route: ERP_ROUTE.reports.machinePerformance },
      { key: 'cho_duyet', label: 'Chờ duyệt', route: ERP_ROUTE.reports.pendingApproval },
    ]
  },
  masterData: {
    label: 'Danh mục',
    icon: Layers,
    color: 'yellow',
    bgLight: 'bg-yellow-50',
    borderLight: 'border-yellow-200',
    textLight: 'text-amber-800',
    textDark: 'dark:text-amber-300',
    buttonBg: 'bg-yellow-700',
    buttonHover: 'hover:bg-yellow-800',
    features: [
      { key: 'chung_loai', label: 'Chủng loại', route: ERP_ROUTE.masterData.categories },
      { key: 'kho', label: 'Kho', route: ERP_ROUTE.masterData.locations },
      { key: 'may_moc', label: 'Máy móc', route: ERP_ROUTE.masterData.machines },
      { key: 'du_an', label: 'Dự án', route: ERP_ROUTE.masterData.projects },
    ]
  },
  system: {
    label: 'Hệ thống',
    icon: Settings,
    color: 'gray',
    bgLight: 'bg-gray-50',
    borderLight: 'border-gray-200',
    textLight: 'text-gray-700',
    textDark: 'dark:text-gray-300',
    buttonBg: 'bg-gray-700',
    buttonHover: 'hover:bg-gray-800',
    features: [
      { key: 'quan_ly_nguoi_dung', label: 'Quản lý người dùng', route: ERP_ROUTE.system.users },
      { key: 'phan_quyen', label: 'Phân quyền', route: ERP_ROUTE.system.roles },
      { key: 'audit_log', label: 'Audit Log', route: ERP_ROUTE.system.auditLog },
      { key: 'backup_restore', label: 'Backup & Restore', route: ERP_ROUTE.system.backupRestore },
      { key: 'cai_dat_he_thong', label: 'Cài đặt hệ thống', route: ERP_ROUTE.system.settings },
    ]
  },
};

const FEATURE_ICONS: Record<string, LucideIcon> = {
  ke_hoach_san_xuat: ClipboardList,
  nhat_ky_gia_cong: NotebookPen,
  nhat_ky_qc: ClipboardCheck,
  nhat_ky_bao_tri: Wrench,
  theo_doi_tien_do: Activity,
  nhap_kho: Package,
  xuat_kho: PackageOpen,
  chuyen_kho: ArrowRightLeft,
  xuat_dau: Droplets,
  kiem_ke_kho: ListChecks,
  ton_kho: HardDrive,
  gia_tri_ton_kho: DollarSign,
  the_kho: ClipboardList,
  lich_su_giao_dich: Clock,
  dashboard_tong_hop: LayoutDashboard,
  bao_cao_kho: Package,
  bao_cao_gia_cong: Drill,
  bao_cao_qc: Microscope,
  bao_cao_bao_tri: Wrench,
  hieu_suat_may: Gauge,
  cho_duyet: Hourglass,
  chung_loai: FolderTree,
  kho: MapPin,
  may_moc: Cpu,
  du_an: ClipboardList,
  quan_ly_nguoi_dung: Users,
  phan_quyen: ShieldCheck,
  audit_log: FileText,
  backup_restore: Database,
  cai_dat_he_thong: Settings,
};

const FEATURE_ICON_COLORS: Record<string, string> = {
  orange: 'bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-200',
  green: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200',
  indigo: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200',
  yellow: 'bg-yellow-100 text-amber-900 dark:bg-yellow-900/40 dark:text-yellow-200',
  gray: 'bg-gray-200 text-gray-800 dark:bg-gray-700 dark:text-gray-100',
};

const MIN_HOME_INFO_WIDTH = 240;
const MAX_HOME_INFO_WIDTH = 440;

const BookmarkButton = React.memo(({ feature, isBookmarked, onToggle }: any) => {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className={`
              absolute top-0.5 right-0.5 h-5 w-5 p-0 
              transition-all duration-200 hover:scale-110
              ${isBookmarked ? 'text-yellow-500' : 'text-gray-300 hover:text-yellow-400'}
            `}
            onClick={(e) => {
              e.stopPropagation();
              onToggle(feature.key);
            }}
          >
            <Star size={12} fill={isBookmarked ? 'currentColor' : 'none'} />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" className="text-xs">
          {isBookmarked ? 'Xóa bookmark' : 'Thêm bookmark'}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
});

BookmarkButton.displayName = 'BookmarkButton';

const ModuleCard = React.memo(({ group, features, navigate, toggleBookmark, bookmarks }: any) => {
  const IconComponent = group.icon;

  return (
    <Card className="overflow-hidden rounded-xl border border-slate-200 bg-white/60 shadow-sm dark:border-slate-700 dark:bg-gray-800/60">
      <div className={`border-b ${group.borderLight} dark:border-gray-700 px-4 py-2.5`}>
        <div className={`flex items-center gap-2 ${group.textLight} ${group.textDark} text-base font-semibold`}>
          <div className={`p-1 rounded-lg ${group.bgLight} dark:bg-gray-700/50`}>
            <IconComponent size={18} />
          </div>
          <span className="truncate">{group.label}</span>
          <span className={`ml-auto rounded-full px-2 py-0.5 text-xs ${group.bgLight} ${group.textLight} ${group.textDark}`}>
            {features.length}
          </span>
        </div>
      </div>
      <div className="bg-transparent p-2">
        <div className="flex flex-wrap items-start justify-start gap-x-2 gap-y-1.5">
          {features.map((feature: any) => {
            const isBookmarked = bookmarks.includes(feature.key);
            const FeatureIcon = FEATURE_ICONS[feature.key] ?? IconComponent;
            return (
              <div key={feature.key} className="relative w-[104px] min-w-0">
                <Button
                  variant="ghost"
                  className="h-auto min-h-[88px] w-full flex-col gap-1 px-1 py-1 text-center whitespace-normal hover:bg-slate-100 dark:hover:bg-gray-700"
                  onClick={() => navigate(feature.route)}
                >
                  <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${FEATURE_ICON_COLORS[group.color] ?? 'bg-slate-100 text-slate-700 dark:bg-gray-700 dark:text-gray-100'}`}>
                    <FeatureIcon size={22} strokeWidth={1.75} />
                  </span>
                  <span className="line-clamp-2 text-[15px] font-medium leading-tight text-slate-800 dark:text-gray-100">
                    {feature.label}
                  </span>
                </Button>
                <div className="pointer-events-none absolute left-1/2 top-1 h-11 w-11 -translate-x-1/2">
                  <div className="pointer-events-auto relative h-full w-full">
                    <BookmarkButton
                      feature={feature}
                      isBookmarked={isBookmarked}
                      onToggle={toggleBookmark}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </Card>
  );
});

ModuleCard.displayName = 'ModuleCard';

const SearchModal = React.memo(({ 
  isOpen, 
  onOpenChange, 
  searchTerm, 
  setSearchTerm, 
  navigate,
  features 
}: any) => {
  const filteredFeatures = features.filter((f: any) =>
    f.label.toLowerCase().includes(searchTerm.toLowerCase()) ||
    f.key.toLowerCase().includes(searchTerm.toLowerCase())
  );
  const hasSearchTerm = Boolean(searchTerm);
  const hasSearchResults = filteredFeatures.length > 0;

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white dark:bg-gray-900 rounded-xl shadow-2xl max-w-md w-full max-h-[80vh] overflow-hidden">
        <div className="p-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
          <h3 className="text-sm sm:text-base font-semibold text-gray-900 dark:text-gray-100">Tìm kiếm ứng dụng</h3>
          <button
            onClick={() => onOpenChange(false)}
            className="p-1 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors"
          >
            <X size={18} className="text-gray-700" />
          </button>
        </div>
        <div className="p-4">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-600" size={16} />
            <Input
              placeholder="Nhập tên ứng dụng..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-9 h-9 text-sm"
              autoFocus
            />
          </div>
          <div className="mt-2 max-h-[300px] overflow-y-auto">
            {!hasSearchTerm && (
              <div className="text-center py-6">
                <div className="text-3xl mb-2">💡</div>
                <p className="text-sm text-gray-600">Nhập từ khóa để tìm kiếm</p>
              </div>
            )}
            {hasSearchTerm && !hasSearchResults && (
              <div className="text-center py-6">
                <div className="text-3xl mb-2">🔍</div>
                <p className="text-sm text-gray-600">Không tìm thấy ứng dụng</p>
              </div>
            )}
            {hasSearchResults && (
              <div className="space-y-1">
                {filteredFeatures.map((f: any) => (
                  <Button
                    key={f.key}
                    variant="ghost"
                    className="w-full justify-start text-sm h-auto py-2 px-3"
                    onClick={() => {
                      navigate(f.route);
                      onOpenChange(false);
                      setSearchTerm('');
                    }}
                  >
                    <span className="truncate">{f.label}</span>
                  </Button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});

SearchModal.displayName = 'SearchModal';

export default function Index() {
  const { user, onlineUsers, onlinePresenceStatus, getUserDisplayName } = useAuth();
  const { canView } = usePermission();
  const navigate = useNavigate();
  const { toast } = useToast();

  const [currentTime, setCurrentTime] = useState(new Date());
  const [homeInfoWidth, setHomeInfoWidth] = useState(280);
  const homeColumnResizeStart = useRef<{ pointerX: number; width: number } | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [showBookmarks, setShowBookmarks] = useState(true);
  const [isDarkMode, setIsDarkMode] = useState(() => {
    if (typeof window === 'undefined') return false;
    const savedTheme = window.localStorage.getItem('theme');
    if (savedTheme) {
      return savedTheme === 'dark';
    }
    return document.documentElement.classList.contains('dark');
  });

  const [bookmarks, setBookmarks] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('erp_bookmarks');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (isDarkMode) {
      root.classList.add('dark');
      root.style.colorScheme = 'dark';
    } else {
      root.classList.remove('dark');
      root.style.colorScheme = 'light';
    }
    window.localStorage.setItem('theme', isDarkMode ? 'dark' : 'light');
  }, [isDarkMode]);

  const toggleTheme = useCallback(() => {
    setIsDarkMode((prev) => {
      const next = !prev;
      toast({
        title: next ? '🌙 Chế độ tối' : '🌞 Chế độ sáng',
        description: next ? 'Đã chuyển sang chế độ tối' : 'Đã chuyển sang chế độ sáng',
        duration: 1500,
      });
      return next;
    });
  }, [toast]);

  const handleHomeColumnResizeStart = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    homeColumnResizeStart.current = { pointerX: event.clientX, width: homeInfoWidth };
  };

  const handleHomeColumnResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!homeColumnResizeStart.current) return;
    const width = homeColumnResizeStart.current.width - (event.clientX - homeColumnResizeStart.current.pointerX);
    setHomeInfoWidth(Math.min(MAX_HOME_INFO_WIDTH, Math.max(MIN_HOME_INFO_WIDTH, width)));
  };

  const handleHomeColumnResizeEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    homeColumnResizeStart.current = null;
  };

  const handleHomeColumnResizeKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const adjustment = event.key === 'ArrowLeft' ? 16 : -16;
    setHomeInfoWidth((width) => Math.min(MAX_HOME_INFO_WIDTH, Math.max(MIN_HOME_INFO_WIDTH, width + adjustment)));
  };

  useEffect(() => {
    localStorage.setItem('erp_bookmarks', JSON.stringify(bookmarks));
  }, [bookmarks]);

  const hasPermission = useCallback((key: string) => {
    try {
      return canView(key);
    } catch {
      return true;
    }
  }, [canView]);

  const toggleBookmark = useCallback((key: string) => {
    setBookmarks(prev => {
      const newBookmarks = prev.includes(key)
        ? prev.filter(k => k !== key)
        : [...prev, key];
      
      toast({
        title: prev.includes(key) ? 'Đã xóa bookmark' : 'Đã thêm bookmark',
        description: prev.includes(key) ? 'Ứng dụng đã được gỡ khỏi danh sách yêu thích' : 'Ứng dụng đã được thêm vào danh sách yêu thích',
        duration: 2000,
      });
      
      return newBookmarks;
    });
  }, [toast]);

  const filterFeatures = useCallback((features: any[]) => {
    if (!searchTerm) return features;
    return features.filter(f =>
      f.label.toLowerCase().includes(searchTerm.toLowerCase()) ||
      f.key.toLowerCase().includes(searchTerm.toLowerCase())
    );
  }, [searchTerm]);

  const allFeatures = useMemo(() => {
    return Object.values(FEATURE_GROUPS).flatMap((g: any) => g.features);
  }, []);

  const filteredGroups = useMemo(() => {
    return Object.entries(FEATURE_GROUPS).filter(([key, group]: [string, any]) => {
      const visibleFeatures = filterFeatures(
        group.features.filter((f: any) => hasPermission(f.key))
      );
      return visibleFeatures.length > 0;
    });
  }, [filterFeatures, hasPermission]);

  const bookmarkedFeatures = useMemo(() => {
    return Object.values(FEATURE_GROUPS)
      .flatMap((g: any) => g.features)
      .filter((f: any) => bookmarks.includes(f.key) && hasPermission(f.key));
  }, [bookmarks, hasPermission]);

  const hasNoResults = useMemo(() => {
    return filteredGroups.length === 0 && searchTerm.length > 0;
  }, [filteredGroups, searchTerm]);

  const formattedDate = currentTime.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

  const formattedTime = currentTime.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
  });
  const dayPeriodLabel = currentTime.getHours() < 12
    ? 'SÁNG'
    : currentTime.getHours() < 18
      ? 'CHIỀU'
      : 'TỐI';
  const weekdayLabel = currentTime.getDay() === 0
    ? 'CHỦ NHẬT'
    : `THỨ ${currentTime.getDay() + 1}`;

  const getGreeting = useCallback(() => {
    const hour = currentTime.getHours();
    if (hour < 12) return { icon: '🌅', text: 'Chào buổi sáng' };
    if (hour < 18) return { icon: '☀️', text: 'Chào buổi chiều' };
    return { icon: '🌙', text: 'Chào buổi tối' };
  }, [currentTime]);

  const greeting = getGreeting();
  const userDisplayName = getUserDisplayName();

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-transparent">
        <div className="app-glass-panel rounded-xl p-8 text-center shadow-lg">
          <div className="text-5xl mb-4">🔐</div>
          <h2 className="text-2xl font-bold text-gray-700 dark:text-gray-300 mb-2">Vui lòng đăng nhập</h2>
          <p className="text-gray-500 dark:text-gray-400 mb-4">Bạn cần đăng nhập để truy cập hệ thống</p>
          <Button onClick={() => navigate('/login')} className="px-8">
            Đăng nhập
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full min-h-0 overflow-hidden bg-transparent transition-colors duration-300">
      <div className="flex h-full min-h-0 w-full flex-col px-1 pt-1 pb-1">

        {/* ===== HEADER ===== */}
        <header className="mb-2 flex h-12 shrink-0 items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white/60 px-4 text-slate-800 shadow-sm backdrop-blur-sm whitespace-nowrap dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-100">
          <div className="flex min-w-0 items-center gap-2">
            <Sheet open={isMobileMenuOpen} onOpenChange={setIsMobileMenuOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="lg:hidden h-8 w-8 shrink-0 text-slate-700 hover:bg-slate-100 dark:text-white dark:hover:bg-slate-800">
                  <Menu size={20} />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="w-[280px] sm:w-[350px] overflow-y-auto">
                <SheetHeader>
                  <SheetTitle className="flex items-center gap-2">
                    <div className="w-6 h-6 bg-gradient-to-br from-blue-600 to-indigo-600 rounded-lg flex items-center justify-center text-white text-xs font-bold">
                      E
                    </div>
                    <span>CK-CNC Management</span>
                  </SheetTitle>
                </SheetHeader>
                <div className="py-4">
                  <div className="space-y-4">
                    {Object.entries(FEATURE_GROUPS).map(([key, group]: [string, any]) => {
                      const visibleFeatures = group.features.filter((f: any) => hasPermission(f.key));
                      if (visibleFeatures.length === 0) return null;
                      const Icon = group.icon;
                      return (
                        <div key={key}>
                          <div className="flex items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-200 mb-2">
                            <Icon size={16} />
                            <span>{group.label}</span>
                          </div>
                          <div className="space-y-1 pl-6">
                            {visibleFeatures.map((f: any) => (
                              <Button
                                key={f.key}
                                variant="ghost"
                                size="sm"
                                className="w-full justify-start text-xs h-auto py-1.5 px-2"
                                onClick={() => {
                                  navigate(f.route);
                                  setIsMobileMenuOpen(false);
                                }}
                              >
                                {f.label}
                              </Button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </SheetContent>
            </Sheet>

            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-xs font-bold text-white">
              E
            </div>
            <h1 className="shrink-0 text-2xl font-bold text-slate-900 dark:text-white" title="Hệ thống quản lý sản xuất & kho">
              CK-CNC Management
            </h1>
            <span className="shrink-0 text-slate-500 dark:text-slate-400">·</span>
            <span className="truncate text-lg font-semibold text-slate-800 dark:text-white">
              {greeting.text}, {userDisplayName}!
            </span>
          </div>

          <div className="hidden md:flex shrink-0 items-center gap-2">
            <div className="relative h-8 w-48">
              <div className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-600">
                <Search size={14} />
              </div>
              <Input
                placeholder="🔍 Tìm kiếm ứng dụng..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="h-8 w-48 rounded-lg border-slate-200 bg-slate-50 pl-8 pr-8 text-xs text-slate-900 placeholder:text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:placeholder:text-slate-300"
              />
              {searchTerm && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="absolute right-1 top-1/2 -translate-y-1/2 h-8 w-8 rounded-full p-0 text-slate-700 hover:bg-slate-200 dark:text-white dark:hover:bg-slate-700"
                  onClick={() => setSearchTerm('')}
                >
                  <X size={16} />
                </Button>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden h-8 w-8 rounded-full text-slate-700 hover:bg-slate-100 dark:text-white dark:hover:bg-slate-800"
              onClick={() => setIsSearchOpen(true)}
            >
              <Search size={18} />
            </Button>

            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0 rounded-full text-slate-700 transition-all duration-200 hover:bg-slate-100 dark:text-white dark:hover:bg-slate-800"
              onClick={toggleTheme}
              aria-label={isDarkMode ? 'Chuyển sang chế độ sáng' : 'Chuyển sang chế độ tối'}
            >
              {isDarkMode ? (
                <Sun 
                  size={20} 
                  className="text-amber-500 transition-all duration-500 hover:scale-110 hover:rotate-90"
                />
              ) : (
                <Moon 
                  size={20} 
                  className="text-slate-700 transition-all duration-500 hover:scale-110 hover:-rotate-90 dark:text-white"
                />
              )}
            </Button>

            {bookmarkedFeatures.length > 0 && (
              <Button
                variant="ghost"
                size="icon"
                className="relative h-8 w-8 rounded-full text-slate-700 hover:bg-slate-100 dark:text-white dark:hover:bg-slate-800"
                onClick={() => {
                  const el = document.getElementById('bookmarks-section');
                  if (el) el.scrollIntoView({ behavior: 'smooth' });
                }}
              >
                <Star size={18} className="fill-yellow-500/20 text-yellow-500" />
                <span className="absolute -top-0.5 -right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-yellow-500 text-[10px] font-bold text-white shadow-lg">
                  {bookmarkedFeatures.length}
                </span>
              </Button>
            )}
          </div>
        </header>

        {/* ===== SEARCH MODAL ===== */}
        <SearchModal
          isOpen={isSearchOpen}
          onOpenChange={setIsSearchOpen}
          searchTerm={searchTerm}
          setSearchTerm={setSearchTerm}
          navigate={navigate}
          features={allFeatures}
        />

        {/* ===== MAIN CONTENT ===== */}
        <div className="flex min-h-0 flex-1 gap-2 overflow-hidden">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
            {bookmarkedFeatures.length > 0 && (
              <div id="bookmarks-section" className="shrink-0 rounded-xl border border-slate-200 bg-white/60 p-2 shadow-sm backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/60">
                <div className="flex items-center justify-between">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs font-medium text-slate-800 hover:bg-yellow-50 hover:text-yellow-700 dark:text-gray-100 dark:hover:bg-yellow-900/30 dark:hover:text-yellow-300"
                    onClick={() => setShowBookmarks(!showBookmarks)}
                  >
                    <Star size={14} className="mr-1.5 fill-yellow-500/20 text-yellow-500" />
                    <span>Bookmarks ({bookmarkedFeatures.length})</span>
                    {showBookmarks ? <ChevronUp size={14} className="ml-1" /> : <ChevronDown size={14} className="ml-1" />}
                  </Button>
                </div>
                {showBookmarks && (
                  <div className="mt-1 flex items-center gap-2 overflow-x-auto pb-1 scrollbar-thin">
                    {bookmarkedFeatures.map((f: any) => (
                      <Button
                        key={f.key}
                        variant="outline"
                        size="sm"
                        className="h-7 shrink-0 whitespace-nowrap px-2 text-xs"
                        onClick={() => navigate(f.route)}
                      >
                        <Star size={11} className="mr-1 fill-yellow-500/20 text-yellow-500" />
                        {f.label}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
              {hasNoResults ? (
                <div className="text-center py-8 sm:py-12">
                  <div className="text-4xl sm:text-5xl mb-3">🔍</div>
                  <h3 className="text-base sm:text-lg font-semibold text-gray-700 dark:text-gray-200">
                    Không tìm thấy ứng dụng
                  </h3>
                  <p className="text-sm text-gray-600 dark:text-gray-300 mt-1">
                    Không có ứng dụng nào phù hợp với từ khóa "{searchTerm}"
                  </p>
                  <Button variant="outline" className="mt-3 text-sm" onClick={() => setSearchTerm('')}>
                    Xóa tìm kiếm
                  </Button>
                </div>
              ) : (
                filteredGroups.map(([key, group]: [string, any]) => {
                  const visibleFeatures = filterFeatures(
                    group.features.filter((f: any) => hasPermission(f.key))
                  );
                  if (visibleFeatures.length === 0) return null;

                  return (
                    <ModuleCard
                      key={key}
                      group={group}
                      features={visibleFeatures}
                      navigate={navigate}
                      toggleBookmark={toggleBookmark}
                      bookmarks={bookmarks}
                    />
                  );
                })
              )}
            </div>
          </div>

          <div
            role="separator"
            aria-label="Kéo để đổi độ rộng cột thông tin"
            aria-orientation="vertical"
            aria-valuemin={MIN_HOME_INFO_WIDTH}
            aria-valuemax={MAX_HOME_INFO_WIDTH}
            aria-valuenow={homeInfoWidth}
            tabIndex={0}
            onPointerDown={handleHomeColumnResizeStart}
            onPointerMove={handleHomeColumnResize}
            onPointerUp={handleHomeColumnResizeEnd}
            onPointerCancel={handleHomeColumnResizeEnd}
            onKeyDown={handleHomeColumnResizeKeyDown}
            className="group hidden w-2 shrink-0 touch-none cursor-col-resize items-center justify-center lg:flex"
          >
            <span className="h-full w-px bg-transparent transition-colors group-hover:bg-blue-400 group-focus:bg-blue-500" />
          </div>

          <div
            style={{ width: homeInfoWidth }}
            className="hidden min-h-0 shrink-0 flex-col gap-2 lg:flex"
          >
            <Card className="shrink-0 border-slate-200 bg-white/70 shadow-sm backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/70">
              <CardContent className="px-3 py-2 text-center">
                <time className="block text-4xl font-light tracking-tight text-slate-800 dark:text-slate-100">
                  {formattedTime}
                </time>
                <div className="text-sm font-medium uppercase tracking-wide text-slate-700 dark:text-slate-300">
                  {dayPeriodLabel} {weekdayLabel}, {formattedDate}
                </div>
              </CardContent>
            </Card>

            <div className="min-h-0 flex-1">
              <DailyNews />
            </div>

            <Card className="shrink-0 border-slate-200 bg-white/70 shadow-sm backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/70">
              <CardContent className="space-y-1 p-3 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-700 dark:text-slate-200">Tổng ứng dụng</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {allFeatures.filter((f: any) => hasPermission(f.key)).length}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-700 dark:text-slate-200">Đã bookmark</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">{bookmarkedFeatures.length}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-700 dark:text-slate-200">Đang online</span>
                  <span className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        onlinePresenceStatus === 'connected'
                          ? 'animate-pulse bg-green-500'
                          : 'bg-slate-400'
                      }`}
                    />
                    {onlinePresenceStatus === 'connected' ? onlineUsers.length : '—'}
                  </span>
                </div>
                <div className="max-h-12 overflow-y-auto pt-1">
                  {onlinePresenceStatus === 'connected' ? (
                    onlineUsers.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {onlineUsers.map((onlineUser) => (
                          <span
                            key={onlineUser.msnv}
                            className="rounded-full bg-green-50 px-1.5 py-0.5 text-[10px] font-medium text-green-800 dark:bg-green-900/40 dark:text-green-200"
                          >
                            {onlineUser.fullName}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">
                        Chưa có ai online
                      </span>
                    )
                  ) : (
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">
                      {onlinePresenceStatus === 'connecting'
                        ? 'Đang kết nối...'
                        : onlinePresenceStatus === 'error'
                        ? 'Không lấy được trạng thái online'
                        : 'Trạng thái online không khả dụng'}
                    </span>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        </div>

        {/* ===== MOBILE FAB ===== */}
        <div className="fixed bottom-4 right-4 flex flex-col gap-2 md:hidden z-50">
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon"
                  className="h-11 w-11 rounded-full shadow-lg bg-blue-600 hover:bg-blue-700 text-white"
                  onClick={() => navigate(ERP_ROUTE.dashboard)}
                >
                  <LayoutDashboard size={18} />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="left">Dashboard</TooltipContent>
            </Tooltip>
          </TooltipProvider>

          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon"
                  className="h-11 w-11 rounded-full shadow-lg bg-green-600 hover:bg-green-700 text-white"
                  onClick={() => navigate(ERP_ROUTE.warehouse.import)}
                >
                  <Package size={18} />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="left">Nhập kho</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>

        <footer className="mt-1 flex min-h-8 shrink-0 items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-white/85 px-3 py-1.5 text-xs text-slate-900 shadow-sm backdrop-blur-md dark:border-slate-700/80 dark:bg-slate-900/85 dark:text-slate-100">
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 font-medium tabular-nums text-slate-800 dark:text-slate-200">
              © {new Date().getFullYear()}
            </span>
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-600" />
            <span className="truncate font-semibold tracking-wide text-slate-900 dark:text-white">
              CK-CNC Management
            </span>
          </div>
          <span className="hidden shrink-0 text-right text-slate-800 dark:text-slate-200 sm:inline">
            Hệ thống quản lý sản xuất và kho
          </span>
        </footer>

      </div>
    </div>
  );
}