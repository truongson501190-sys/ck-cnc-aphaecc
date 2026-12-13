// Hằng số dự phòng duy nhất cho tài khoản admin gốc (khớp trigger 039 của DB)
export const SUPER_ADMIN_MSNV = '1118';

interface UserLike {
  role?: string;
  msnv?: string;
}

// Nhóm 1: user hiện tại có quyền super admin? -> ưu tiên role, fallback hằng số
export function isSuperAdmin(user: UserLike | null | undefined): boolean {
  if (!user) return false;
  return user.role === 'admin' || user.msnv === SUPER_ADMIN_MSNV;
}

// Nhóm 2: tài khoản admin bất khả xâm phạm (không được xóa/khóa)?
export function isProtectedAdmin(msnv: string | null | undefined): boolean {
  if (!msnv) return false;
  return msnv === SUPER_ADMIN_MSNV;
}
