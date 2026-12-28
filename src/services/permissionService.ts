// src/services/permissionService.ts
import { requestBackend } from '../lib/backendApi';
import {
  type UserPermissions,
  type PermissionLevel,
  levelToFlag,
  flagToLevel,
  permissionsToLevels,
  levelsToPermissions,
  createDefaultPermissionLevels,
  createAdminPermissions,
  createDefaultPermissions,
  PERMISSION_KEYS,
} from '../lib/permissions';
import { isProtectedAdmin } from '../lib/authRoles';

export interface UserPermission {
  id?: string;
  msnv: string;
  module_key: string;
  can_view: boolean;
  can_add: boolean;
  can_edit: boolean;
  can_delete: boolean;
  can_approve: boolean;
  can_export: boolean;
  created_at?: string;
  updated_at?: string;
}

function getLocalPermissionsFallback(msnv: string): UserPermissions {
  return isProtectedAdmin(msnv)
    ? createAdminPermissions()
    : createDefaultPermissions();
}

/**
 * Permission Service - Single Source of Truth for all permissions
 */
export const PermissionService = {
  /**
   * Get all permissions for an employee as UserPermissions (PermissionFlag format)
   */
  async getByMsnv(msnv: string): Promise<UserPermissions> {
    const response = await requestBackend(
      `/api/user-permissions/${encodeURIComponent(msnv)}`,
    );
    const data = await response.json() as UserPermission[];
    const result: UserPermissions = {};
    for (const key of PERMISSION_KEYS) {
      result[key] = { view: false, add: false, edit: false, delete: false, approve: false, export: false };
    }

    for (const permission of data) {
      result[permission.module_key] = {
        view: permission.can_view,
        add: permission.can_add,
        edit: permission.can_edit,
        delete: permission.can_delete,
        approve: permission.can_approve,
        export: permission.can_export,
      };
    }
    return Object.keys(data).length > 0 ? result : getLocalPermissionsFallback(msnv);
  },

  /**
   * Get all permissions for an employee as PermissionLevel map
   */
  async getLevelsByMsnv(msnv: string): Promise<Record<string, PermissionLevel>> {
    const permissions = await this.getByMsnv(msnv);
    return permissionsToLevels(permissions);
  },

  /**
   * Get all permissions grouped by employee MSNV
   */
  async getAllGrouped(): Promise<Record<string, UserPermission[]>> {
    const response = await requestBackend('/api/user-permissions');
    const data = await response.json() as UserPermission[];

    const grouped: Record<string, UserPermission[]> = {};
    for (const perm of (data as UserPermission[])) {
      if (!grouped[perm.msnv]) grouped[perm.msnv] = [];
      grouped[perm.msnv].push(perm);
    }
    return grouped;
  },

  /**
   * Save permissions for an employee (replace all existing)
   * Accepts either UserPermissions (PermissionFlag) or PermissionLevel map
   */
  async saveForMsnv(
    msnv: string,
    permissions: UserPermissions | Record<string, PermissionLevel>
  ): Promise<void> {
    // Kiểm tra xem là PermissionFlag hay PermissionLevel
    const isLevelMap = Object.values(permissions).every(
      v => v === 'none' || v === 'view' || v === 'full'
    );

    let userPermissions: UserPermissions;
    if (isLevelMap) {
      userPermissions = levelsToPermissions(permissions as Record<string, PermissionLevel>);
    } else {
      userPermissions = permissions as UserPermissions;
    }

    await requestBackend(`/api/user-permissions/${encodeURIComponent(msnv)}`, {
      method: 'PUT',
      body: JSON.stringify({ permissions: userPermissions }),
    });

    // Clear cache
    this.clearCache(msnv);
  },

  /**
   * Save permissions as PermissionLevel map
   */
  async saveLevelsForMsnv(
    msnv: string,
    levels: Record<string, PermissionLevel>
  ): Promise<void> {
    await this.saveForMsnv(msnv, levels);
  },

  /**
   * Create default permissions for a new employee
   */
  async createDefaultPermissions(msnv: string): Promise<void> {
    const defaultLevels = createDefaultPermissionLevels();
    await this.saveLevelsForMsnv(msnv, defaultLevels);
  },

  /**
   * Check if employee has permission for a module
   */
  async checkPermission(
    msnv: string,
    moduleKey: string,
    required: 'view' | 'edit'
  ): Promise<boolean> {
    const permissions = await this.getByMsnv(msnv);
    const flag = permissions[moduleKey];
    if (!flag) return false;
    if (required === 'view') return flag.view || flag.edit || flag.add || flag.delete || flag.approve;
    if (required === 'edit') return flag.edit || flag.add || flag.delete || flag.approve;
    return false;
  },

  /**
   * Clear cache for an employee
   */
  clearCache(msnv: string): void {
    const keys = [
      `permissions_${msnv}`,
      `wms_permissions_${msnv}`,
    ];
    for (const key of keys) {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    }
  },

  /**
   * Clear all permission cache
   */
  clearAllCache(): void {
    const keys = Object.keys(localStorage);
    for (const key of keys) {
      if (key.startsWith('permissions_') || key.startsWith('wms_permissions_')) {
        localStorage.removeItem(key);
      }
    }
  },
};

// Export helper functions for backward compatibility
export const loadPermissions = PermissionService.getByMsnv;
export const savePermissions = PermissionService.saveForMsnv;
