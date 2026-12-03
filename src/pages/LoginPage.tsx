import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useAuth } from '@/contexts/AuthContext';
import { ERP_ROUTE } from '@/modules/erp/routes';
import {
  User,
  Lock,
  AlertCircle,
  Eye,
  EyeOff,
  Settings,
  LogIn,
} from 'lucide-react';

const CncBackdrop: React.FC = () => (
  <>
    <video
      className="login-background-video"
      autoPlay
      muted
      loop
      playsInline
      preload="auto"
      aria-hidden="true"
      onError={() => console.error('Unable to load the login background video from Pexels.')}
    >
      <source
        src="https://videos.pexels.com/video-files/36591394/15514064_2560_1440_30fps.mp4"
        type="video/mp4"
      />
    </video>
    <div className="login-background-overlay" aria-hidden="true" />
    <img
      className="login-left-image"
      src="/assets/login-cnc-left.png"
      alt=""
      aria-hidden="true"
    />
    <img
      className="login-right-image"
      src="/assets/login-machined-parts.png"
      alt=""
      aria-hidden="true"
    />
    <div className="login-blue-accents" aria-hidden="true" />
  </>
);

const LoginPage: React.FC = () => {
  const [msnv, setMsnv] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setIsLoading(true);

    try {
      const success = await login(msnv, password, rememberMe);
      if (success) {
        if (rememberMe) {
          localStorage.setItem('rememberedUser', msnv);
        } else {
          localStorage.removeItem('rememberedUser');
        }
        navigate(ERP_ROUTE.dashboard);
      } else {
        setError('MSNV hoặc mật khẩu không đúng');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đã xảy ra lỗi khi đăng nhập');
    } finally {
      setIsLoading(false);
    }
  };

  // Load remembered user on component mount
  React.useEffect(() => {
    const rememberedUser = localStorage.getItem('rememberedUser');
    if (rememberedUser) {
      setMsnv(rememberedUser);
      setRememberMe(true);
    }
  }, []);

  return (
    <div className="login-page">
      <CncBackdrop />

      <div className="login-content relative z-10 w-full max-w-[18.5rem] sm:max-w-[26rem] lg:max-w-[28rem]">
        <div className="mb-3 text-center sm:mb-6">
          <div className="mb-2 flex justify-center sm:mb-4">
            <img
              src="/assets/alphaecc-login-logo.png"
              alt="AlphaEcc logo"
              className="login-logo-image"
            />
          </div>
          
          <h1 className="login-heading mb-2 text-xl font-extrabold tracking-wide text-[#002b5c] sm:text-4xl lg:text-[3.25rem]">
            XƯỞNG CK-CNC
          </h1>
          <div className="login-title-divider" aria-hidden="true">
            <span />
            <Settings className="h-4 w-4 sm:h-5 sm:w-5" />
            <span />
          </div>
          <p className="mt-2 text-[0.8rem] font-semibold italic text-slate-700 sm:text-lg">
            Hệ thống quản lý kho nội bộ
          </p>
        </div>

        <Card className="login-card rounded-xl">
          <CardHeader className="items-center space-y-0 p-4 pb-3 sm:p-5 sm:pb-4">
            <CardTitle className="text-lg font-bold text-[#002b5c] sm:text-xl">
              Đăng nhập
            </CardTitle>
          </CardHeader>
          
          <CardContent className="px-4 pb-4 sm:px-6 sm:pb-6">
            <form onSubmit={handleSubmit} className="space-y-3 sm:space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="msnv" className="text-[0.8rem] font-semibold text-slate-950 sm:text-base">
                  Mã số nhân viên
                </Label>
                <div className="relative">
                  <User className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <Input
                    id="msnv"
                    type="text"
                    value={msnv}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMsnv(e.target.value)}
                    placeholder="Nhập MSNV"
                    className="h-10 rounded-md border-[#aeb9c6] bg-white pl-10 text-sm font-semibold text-slate-950 placeholder:text-slate-600 focus-visible:border-[#0056b3] focus-visible:ring-[#0056b3]/20 sm:h-12 sm:text-base"
                    required
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="password" className="text-[0.8rem] font-semibold text-slate-950 sm:text-base">
                  Mật khẩu
                </Label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <Input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPassword(e.target.value)}
                    placeholder="Nhập mật khẩu"
                    className="h-10 rounded-md border-[#aeb9c6] bg-white pl-10 pr-10 text-sm font-semibold text-slate-950 placeholder:text-slate-600 focus-visible:border-[#0056b3] focus-visible:ring-[#0056b3]/20 sm:h-12 sm:text-base"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 transition-colors hover:text-slate-800"
                    aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-5 h-5" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center">
                <input
                  type="checkbox"
                  id="remember"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="h-4 w-4 shrink-0 cursor-pointer accent-blue-600"
                />
                <label
                  htmlFor="remember"
                  className="ml-2 cursor-pointer select-none text-xs font-medium text-slate-950 sm:text-base"
                >
                  Ghi nhớ đăng nhập
                </label>
              </div>

              {error && (
                <Alert className="rounded-md border-red-200 bg-red-50">
                  <AlertCircle className="h-4 w-4 text-red-600" />
                  <AlertDescription className="font-medium text-red-800">
                    {error}
                  </AlertDescription>
                </Alert>
              )}

              <Button
                type="submit"
                disabled={isLoading}
                className="login-submit-button h-10 w-full rounded-md text-sm font-semibold sm:h-12 sm:text-lg"
              >
                <LogIn className="h-5 w-5" />
                {isLoading ? 'Đang đăng nhập...' : 'Đăng nhập'}
              </Button>
            </form>

            {/* Demo/account helper UI removed per user request */}
          </CardContent>
        </Card>
        <footer className="mt-3 text-center sm:mt-4">
          <p className="text-[0.7rem] font-semibold text-slate-800 sm:text-sm">
            © 2026 Alpha ECC - Xưởng CNC-CK Production Management System
          </p>
          <p className="text-[0.7rem] font-semibold text-slate-900 sm:text-sm">
            Created by: Nguyễn Trường Sơn
          </p>
          <div className="login-footer-tagline">
            <span />
            <p>CHÍNH XÁC • HIỆU QUẢ • PHÁT TRIỂN BỀN VỮNG</p>
            <span />
          </div>
        </footer>
      </div>
    </div>
  );
};

export default LoginPage;