// src/contexts/AuthContext.tsx
import * as React from 'react';
const { createContext, useState, useCallback, useEffect } = React;
type ReactNode = React.ReactNode;
import type { User, UserPermissions } from '../types/user';
import { hasPermissionFlag } from '../lib/permissions';
import { requestBackend } from '../lib/backendApi';
import { supabase, supabaseAnonKey, supabaseUrl } from '../lib/supabase';
import type { Employee } from '../services/employeeService';
import { isSuperAdmin } from '../lib/authRoles';

const LEGACY_BACKEND_ACCESS_TOKEN_KEY = 'backendAccessToken';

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

interface EmployeeLoginResponse {
  session?: {
    access_token: string;
    refresh_token: string;
  };
}

interface OnlineUserPresence {
  msnv: string;
  fullName: string;
}

interface OnlineUserPresenceRow {
  msnv: string;
  full_name: string;
}

type OnlinePresenceStatus = 'connecting' | 'connected' | 'unavailable' | 'error';

function isOnlineUserPresence(value: unknown): value is OnlineUserPresenceRow {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return typeof row.msnv === 'string' && typeof row.full_name === 'string';
}

function mapOnlineUserPresence(value: unknown): OnlineUserPresence | null {
  if (!isOnlineUserPresence(value)) return null;
  return { msnv: value.msnv, fullName: value.full_name };
}

function clearStoredSession(): void {
  localStorage.removeItem('sessionUser');
  sessionStorage.removeItem('sessionUser');
  localStorage.removeItem(LEGACY_BACKEND_ACCESS_TOKEN_KEY);
  sessionStorage.removeItem(LEGACY_BACKEND_ACCESS_TOKEN_KEY);
}

async function fetchCurrentEmployee(): Promise<AuthEmployee> {
  const response = await requestBackend('/auth/me');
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
  onlineUsers: OnlineUserPresence[];
  onlinePresenceStatus: OnlinePresenceStatus;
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
  const [onlineUsers, setOnlineUsers] = useState<OnlineUserPresence[]>([]);
  const [onlinePresenceStatus, setOnlinePresenceStatus] =
    useState<OnlinePresenceStatus>('unavailable');
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Load user permissions through the protected Supabase function.
  const loadPermissions = useCallback(async (msnv: string): Promise<UserPermissions> => {
    const response = await requestBackend('/auth/permissions');
    const permissions = await response.json() as UserPermissions;
    console.log('📥 loadPermissions:', { msnv, perms: JSON.stringify(permissions, null, 2) });
    return permissions;
  }, []);

  // Refresh user data and permissions from Supabase.
  const refreshUser = useCallback(async () => {
    if (!user) return;
    try {
      const emp = await fetchCurrentEmployee();
      const perms = await loadPermissions(user.msnv);
      const userData = mapEmployeeToUser(emp, perms);
      setUser(userData);
      const storage = localStorage.getItem('rememberedUser') ? localStorage : sessionStorage;
      storage.setItem('sessionUser', JSON.stringify(userData));
    } catch (e) {
      console.error('❌ Failed to refresh user:', e);
      if (e instanceof Error && e.message.includes('expired')) {
        clearStoredSession();
        setAccessToken(null);
        setUser(null);
      }
    }
  }, [user, loadPermissions]);

  // Restore the Supabase Auth session on mount.
  useEffect(() => {
    const init = async () => {
      try {
        const storedSession = localStorage.getItem('sessionUser') || sessionStorage.getItem('sessionUser');
        if (!supabase) throw new Error('Supabase is not configured');
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        const session = data.session;

        if (storedSession && session) {
          const parsed = JSON.parse(storedSession) as User;
          const emp = await fetchCurrentEmployee();
          if (emp.msnv !== parsed.msnv || emp.status !== 'active') {
            throw new Error('Stored session is no longer valid');
          }
          const perms = await loadPermissions(emp.msnv);
          const userData = mapEmployeeToUser(emp, perms);
          setAccessToken(session.access_token);
          setUser(userData);
          console.log('✅ User loaded:', userData.msnv);
        } else if (storedSession || session) {
          clearStoredSession();
          await supabase.auth.signOut({ scope: 'local' });
        }
      } catch (e) {
        console.error('❌ Init error:', e);
        clearStoredSession();
        if (supabase) await supabase.auth.signOut({ scope: 'local' });
      } finally {
        setLoading(false);
      }
    };
    init();
  }, [loadPermissions]);

  useEffect(() => {
    if (!supabase || !user?.msnv) {
      setOnlineUsers([]);
      setOnlinePresenceStatus('unavailable');
      return;
    }

    let disposed = false;
    let refreshing = false;
    let authUserId: string | null = null;
    setOnlineUsers([]);
    setOnlinePresenceStatus('connecting');

    const refreshOnlineUsers = async () => {
      if (disposed || refreshing) return;
      refreshing = true;
      try {
        const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!sessionData.session?.user.id) {
          throw new Error('Không tìm thấy phiên Supabase đang đăng nhập.');
        }
        authUserId = sessionData.session.user.id;

        const { error: heartbeatError } = await supabase.rpc(
          'touch_app_online_presence',
          {
            p_msnv: user.msnv,
            p_full_name: user.fullName || user.ho_ten,
          }
        );
        if (heartbeatError) throw heartbeatError;

        const { data, error: listError } = await supabase.rpc('list_app_online_presence');
        if (listError) throw listError;

        const usersByMsnv = new Map<string, OnlineUserPresence>();
        if (Array.isArray(data)) {
          data.forEach((row: unknown) => {
            const onlineUser = mapOnlineUserPresence(row);
            if (onlineUser) usersByMsnv.set(onlineUser.msnv, onlineUser);
          });
        }

        if (!disposed) {
          setOnlineUsers(
            Array.from(usersByMsnv.values()).sort((a, b) =>
              a.fullName.localeCompare(b.fullName, 'vi')
            )
          );
          setOnlinePresenceStatus('connected');
        }
      } catch (error) {
        console.error('Không thể cập nhật danh sách người online:', error);
        if (!disposed) {
          setOnlineUsers([]);
          setOnlinePresenceStatus('error');
        }
      } finally {
        refreshing = false;
      }
    };

    void refreshOnlineUsers();
    const heartbeatInterval = setInterval(() => {
      void refreshOnlineUsers();
    }, 30_000);

    return () => {
      disposed = true;
      clearInterval(heartbeatInterval);
      if (authUserId) {
        void supabase
          .from('app_online_presence')
          .delete()
          .eq('auth_user_id', authUserId)
          .then((result: { error: unknown }) => {
            if (result.error) {
              console.error('Không thể xóa trạng thái online:', result.error);
            }
          })
          .catch((error: unknown) => {
            console.error('Không thể xóa trạng thái online:', error);
          });
      }
    };
  }, [user?.msnv, user?.fullName, user?.ho_ten]);

  // ===== LOGIN =====
  const login = useCallback(
    async (msnv: string, password: string, rememberMe = false): Promise<boolean> => {
      console.log('🔐 Login attempt:', msnv);
      if (!supabase) throw new Error('Supabase chưa được cấu hình.');
      if (!supabaseUrl || !supabaseAnonKey) {
        throw new Error('Thiếu cấu hình Supabase cho đăng nhập.');
      }

      localStorage.setItem('rememberLogin', String(rememberMe));
      try {
        const response = await fetch(`${supabaseUrl}/functions/v1/employee-login`, {
          method: 'POST',
          headers: {
            apikey: supabaseAnonKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ msnv, password }),
        });
        if (response.status === 401) {
          clearStoredSession();
          setAccessToken(null);
          setUser(null);
          await supabase.auth.signOut({ scope: 'local' });
          console.warn('❌ User not found or inactive');
          return false;
        }
        if (!response.ok) {
          const body = await response.json().catch(() => null) as { error?: string } | null;
          throw new Error(body?.error || `Đăng nhập thất bại (${response.status})`);
        }

        const result = await response.json() as EmployeeLoginResponse;
        if (!result.session?.access_token || !result.session.refresh_token) {
          throw new Error('Supabase Auth trả về phiên đăng nhập không hợp lệ.');
        }
        const { error: sessionError } = await supabase.auth.setSession({
          access_token: result.session.access_token,
          refresh_token: result.session.refresh_token,
        });
        if (sessionError) throw sessionError;

        const employee = await fetchCurrentEmployee();
        const perms = await loadPermissions(msnv);
        const userData = mapEmployeeToUser(employee, perms);

        setUser(userData);
        const storage = rememberMe ? localStorage : sessionStorage;
        setAccessToken(result.session.access_token);

        if (rememberMe) {
          localStorage.setItem('rememberedUser', msnv);
        } else {
          localStorage.removeItem('rememberedUser');
        }

        storage.setItem('sessionUser', JSON.stringify(userData));
        console.log('✅ Login success');
        return true;
      } catch (e) {
        await supabase.auth.signOut({ scope: 'local' });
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
    if (supabase) {
      void supabase.auth.signOut({ scope: 'local' }).catch((error: unknown) => {
        console.error('❌ Supabase sign-out failed:', error);
      });
    }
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
    if (isSuperAdmin(user)) {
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
    onlineUsers,
    onlinePresenceStatus,
    accessToken,
    isAuthenticated: !!user,
    isAdmin: isSuperAdmin(user),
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