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

      <div className="relative z-10 w-full max-w-xl">
        <div className="mb-8 text-center">
          <div className="mb-4 flex justify-center">
            <img
              src="/assets/alphaecc-login-logo.png"
              alt="AlphaEcc logo"
              className="login-logo-image"
            />
          </div>
          
          <h1 className="login-heading mb-2 text-4xl font-extrabold tracking-wide text-[#002b5c] sm:text-[3.5rem] lg:text-[4rem]">
            XƯỞNG CK-CNC
          </h1>
          <div className="login-title-divider" aria-hidden="true">
            <span />
            <Settings className="h-5 w-5" />
            <span />
          </div>
          <p className="mt-2 text-2xl font-semibold italic text-slate-700">
            Hệ thống quản lý kho nội bộ
          </p>
        </div>

        <Card className="login-card rounded-xl">
          <CardHeader className="items-center space-y-0 pb-5">
            <CardTitle className="text-2xl font-bold text-[#002b5c] sm:text-3xl">
              Đăng nhập
            </CardTitle>
          </CardHeader>
          
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="space-y-2">
                <Label htmlFor="msnv" className="text-xl font-bold text-slate-950">
                  Mã số nhân viên
                </Label>
                <div className="relative">
                  <User className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" />
                  <Input
                    id="msnv"
                    type="text"
                    value={msnv}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMsnv(e.target.value)}
                    placeholder="Nhập MSNV"
                    className="h-14 rounded-md border-[#aeb9c6] bg-white pl-11 text-xl font-bold text-slate-950 placeholder:text-slate-600 focus-visible:border-[#0056b3] focus-visible:ring-[#0056b3]/20"
                    required
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="password" className="text-xl font-bold text-slate-950">
                  Mật khẩu
                </Label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" />
                  <Input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPassword(e.target.value)}
                    placeholder="Nhập mật khẩu"
                    className="h-14 rounded-md border-[#aeb9c6] bg-white pl-11 pr-11 text-xl font-bold text-slate-950 placeholder:text-slate-600 focus-visible:border-[#0056b3] focus-visible:ring-[#0056b3]/20"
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
                  className="h-5 w-5 shrink-0 cursor-pointer accent-blue-600"
                />
                <label
                  htmlFor="remember"
                  className="ml-3 cursor-pointer select-none text-lg font-bold text-slate-950"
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
                className="login-submit-button h-14 w-full rounded-md text-xl font-bold"
              >
                <LogIn className="h-5 w-5" />
                {isLoading ? 'Đang đăng nhập...' : 'Đăng nhập'}
              </Button>
            </form>

            {/* Demo/account helper UI removed per user request */}
          </CardContent>
        </Card>
        <footer className="mt-5 text-center">
          <p className="text-base font-semibold text-slate-800">
            © 2026 Alpha ECC - Xưởng CNC-CK Production Management System
          </p>
          <p className="text-base font-semibold text-slate-900">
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