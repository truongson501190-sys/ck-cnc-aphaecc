// src/contexts/AuthContext.tsx
import * as React from 'react';
const { createContext, useState, useCallback, useEffect } = React;
type ReactNode = React.ReactNode;
import type { User, UserPermissions } from '../types/user';
import { hasPermissionFlag } from '../lib/permissions';
import {
  BACKEND_ACCESS_TOKEN_KEY,
  getBackendAccessToken,
  getBackendApiUrl,
} from '../lib/backendAuth';
import type { Employee } from '../services/employeeService';
import { PermissionService } from '../services/permissionService';

type AuthEmployee = Pick<
  Employee,
  | 'msnv'
  | 'ho_ten'
  | 'role'
  | 'role_group'
  | 'status'
  | 'phong_ban'
  | 'chuc_vu'
  | 'email'
>;

interface LoginResponse {
  access_token: string;
  token_type: 'bearer';
  user: AuthEmployee;
}

class AuthApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

async function requestAuth(path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(getBackendApiUrl(path), init);
  } catch (error) {
    if (error instanceof TypeError) {
      throw new AuthApiError(
        'Không kết nối được backend. Kiểm tra backend đang chạy và VITE_AI_API_URL.',
        0
      );
    }
    throw error;
  }
}

async function getAuthApiError(response: Response): Promise<AuthApiError> {
  const body = await response.text();
  let detail = body;
  try {
    const parsed: unknown = JSON.parse(body);
    if (
      parsed &&
      typeof parsed === 'object' &&
      'detail' in parsed &&
      typeof parsed.detail === 'string'
    ) {
      detail = parsed.detail;
    }
  } catch {
    // Keep the response body as the diagnostic message when it is not JSON.
  }

  if (detail === 'Backend employee authentication is not configured') {
    detail = 'Backend thiếu SUPABASE_SERVICE_ROLE_KEY để xác thực nhân viên.';
  } else if (detail === 'JWT authentication is not configured') {
    detail = 'Backend thiếu JWT_SECRET_KEY để tạo phiên đăng nhập.';
  }
  return new AuthApiError(detail || `Backend authentication failed (${response.status})`, response.status);
}

function storeAccessToken(token: string, rememberMe: boolean): void {
  localStorage.removeItem(BACKEND_ACCESS_TOKEN_KEY);
  sessionStorage.removeItem(BACKEND_ACCESS_TOKEN_KEY);
  (rememberMe ? localStorage : sessionStorage).setItem(BACKEND_ACCESS_TOKEN_KEY, token);
}

function clearStoredSession(): void {
  localStorage.removeItem('sessionUser');
  sessionStorage.removeItem('sessionUser');
  localStorage.removeItem(BACKEND_ACCESS_TOKEN_KEY);
  sessionStorage.removeItem(BACKEND_ACCESS_TOKEN_KEY);
}

async function fetchCurrentEmployee(token: string): Promise<AuthEmployee> {
  const response = await requestAuth('/auth/me', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    throw await getAuthApiError(response);
  }
  return response.json() as Promise<AuthEmployee>;
}

// Map Employee to User
function mapEmployeeToUser(emp: AuthEmployee, permissions: UserPermissions): User {
  return {
    msnv: emp.msnv,
    fullName: emp.ho_ten,
    role: emp.role || 'user',
    roleGroup: emp.role_group || emp.chuc_vu || 'User',
    status: emp.status || 'active',
    ho_ten: emp.ho_ten,
    phong_ban: emp.phong_ban ?? undefined,
    chuc_vu: emp.chuc_vu ?? undefined,
    username: emp.ho_ten,
    email: emp.email || undefined,
    avatar: (emp as any).avatar || (emp as any).profile_image || undefined,
    profileImage: (emp as any).profile_image || (emp as any).avatar || undefined,
    profile_image: (emp as any).profile_image || (emp as any).avatar || undefined,
    permissions
  };
}

// ================= CONTEXT =================
interface AuthContextType {
  user: User | null;
  accessToken: string | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  login: (msnv: string, password: string, rememberMe?: boolean) => Promise<boolean>;
  logout: () => void;
  updateProfile: (updatedUser: Partial<User>) => void;
  hasPermission: (module: string, level: 'view' | 'edit') => boolean;
  refreshUser: () => Promise<void>;
  getUserAvatar: () => string;
  getUserDisplayName: () => string;
  getUserInitial: () => string;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// ================= PROVIDER =================
interface AuthProviderProps {
  children: ReactNode;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Load user permissions from Supabase
  const loadPermissions = useCallback(async (msnv: string): Promise<UserPermissions> => {
    const perms = await PermissionService.getByMsnv(msnv);
    console.log('📥 loadPermissions:', { msnv, perms: JSON.stringify(perms, null, 2) });
    return perms;
  }, []);

  // Refresh user data and permissions from Supabase
  const refreshUser = useCallback(async () => {
    if (!user) return;
    try {
      const token = accessToken || getBackendAccessToken();
      if (!token) throw new Error('Missing backend access token');
      const emp = await fetchCurrentEmployee(token);
      const perms = await loadPermissions(user.msnv);
      const userData = mapEmployeeToUser(emp, perms);
      setUser(userData);
      const storage = localStorage.getItem('rememberedUser') ? localStorage : sessionStorage;
      storage.setItem('sessionUser', JSON.stringify(userData));
    } catch (e) {
      console.error('❌ Failed to refresh user:', e);
      if (e instanceof AuthApiError && e.status === 401) {
        clearStoredSession();
        setAccessToken(null);
        setUser(null);
      }
    }
  }, [user, accessToken, loadPermissions]);

  // Load session user on mount
  useEffect(() => {
    const init = async () => {
      try {
        const storedSession = localStorage.getItem('sessionUser') || sessionStorage.getItem('sessionUser');
        const token = getBackendAccessToken();

        if (storedSession && token) {
          const parsed = JSON.parse(storedSession);
          const emp = await fetchCurrentEmployee(token);
          if (emp.msnv !== parsed.msnv || emp.status !== 'active') {
            throw new AuthApiError('Stored session is no longer valid', 401);
          }
          const perms = await loadPermissions(emp.msnv);
          const userData = mapEmployeeToUser(emp, perms);
          setAccessToken(token);
          setUser(userData);
          console.log('✅ User loaded:', userData.msnv);
        } else if (storedSession || token) {
          clearStoredSession();
        }
      } catch (e) {
        console.error('❌ Init error:', e);
        if (e instanceof AuthApiError && e.status === 401) clearStoredSession();
      } finally {
        setLoading(false);
      }
    };
    init();
  }, [loadPermissions]);

  // ===== LOGIN =====
  const login = useCallback(
    async (msnv: string, password: string, rememberMe = false): Promise<boolean> => {
      console.log('🔐 Login attempt:', msnv);
      try {
        const response = await requestAuth('/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ username: msnv, password }),
        });
        if (response.status === 401) {
          console.warn('❌ User not found or inactive');
          return false;
        }
        if (!response.ok) {
          throw await getAuthApiError(response);
        }

        const result = await response.json() as LoginResponse;
        if (!result.access_token || !result.user?.msnv) {
          throw new Error('Backend returned an invalid login response');
        }
        const perms = await loadPermissions(msnv);
        const userData = mapEmployeeToUser(result.user, perms);

        setUser(userData);
        const storage = rememberMe ? localStorage : sessionStorage;
        storeAccessToken(result.access_token, rememberMe);
        setAccessToken(result.access_token);

        if (rememberMe) {
          localStorage.setItem('rememberedUser', msnv);
        } else {
          localStorage.removeItem('rememberedUser');
        }

        storage.setItem('sessionUser', JSON.stringify(userData));
        console.log('✅ Login success');
        return true;
      } catch (e) {
        console.error('❌ Login error:', e);
        throw e;
      }
    },
    [loadPermissions]
  );

  const logout = useCallback(() => {
    setUser(null);
    setAccessToken(null);
    clearStoredSession();
    console.log('🚪 Logout');
  }, []);

  const updateProfile = useCallback((updated: Partial<User>) => {
    setUser(prev => prev ? { ...prev, ...updated } : null);
  }, []);

  const hasPermission = useCallback((module: string, level: 'view' | 'edit') => {
    if (!user) {
      console.log('❌ hasPermission: User not logged in');
      return false;
    }
    if (user.role === 'admin' || user.msnv === '1118') {
      console.log('✅ hasPermission: Admin or super user');
      return true;
    }
    if (!user.permissions) {
      console.log('❌ hasPermission: No permissions found');
      return false;
    }
    const modulePermissions = user.permissions[module];
    const result = hasPermissionFlag(modulePermissions as any, level);
    console.log(`🔍 hasPermission(${module}, ${level}):`, JSON.stringify({ modulePermissions }, null, 2), 'result:', result);
    return result;
  }, [user]);

  // Helper functions
  const getUserAvatar = useCallback((): string => {
    if (!user) return '';
    return user.avatar || user.profileImage || user.profile_image || '';
  }, [user]);

  const getUserDisplayName = useCallback((): string => {
    if (!user) return 'User';
    return user.fullName || user.ho_ten || user.username || 'User';
  }, [user]);

  const getUserInitial = useCallback((): string => {
    if (!user) return 'U';
    const name = user.fullName || user.ho_ten || user.username || 'User';
    return name.charAt(0).toUpperCase();
  }, [user]);

  const value: AuthContextType = {
    user,
    accessToken,
    isAuthenticated: !!user,
    isAdmin: user?.role === 'admin' || user?.msnv === '1118',
    login,
    logout,
    updateProfile,
    hasPermission,
    refreshUser,
    getUserAvatar,
    getUserDisplayName,
    getUserInitial,
  };

  if (loading) {
    return React.createElement('div', { className: 'flex items-center justify-center h-screen' },
      React.createElement('div', { className: 'animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600' })
    );
  }

  return React.createElement(AuthContext.Provider, { value }, children);
};

export const useAuth = (): AuthContextType => {
  const context = React.useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
};