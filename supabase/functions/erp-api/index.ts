import bcrypt from "npm:bcryptjs@2.4.3";
import {
  getServiceRoleKey,
  getSupabaseKey,
} from "../_shared/supabaseKeys.ts";
import {
  isMaintenanceMode,
  shouldBlockForMaintenance,
} from "./maintenance.ts";

type JsonRecord = Record<string, unknown>;

interface Employee {
  msnv: string;
  ho_ten: string;
  status: string;
  role: string | null;
  role_group: string | null;
  phong_ban: string | null;
  chuc_vu: string | null;
  email: string | null;
  password_hash?: string;
  supabase_auth_id?: string | null;
}

interface AuthenticatedEmployee {
  msnv: string;
  role: string;
  role_group: string;
  employee: Employee;
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

class PostgrestApiError extends ApiError {
  constructor(
    status: number,
    readonly responseText: string,
  ) {
    super(status, status === 404 ? "Record not found" : "Supabase data service failed");
  }
}

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const anonKey = getSupabaseKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
const serviceRoleKey = getServiceRoleKey();
const maintenanceMode = isMaintenanceMode(Deno.env.get("MAINTENANCE_MODE"));
const allowedOrigins = (
  Deno.env.get("ALLOWED_ORIGINS") ??
  "https://ck-cnc-aphaecc.vercel.app,http://localhost:3000,http://localhost:3001,http://localhost:5173,http://127.0.0.1:3001,http://127.0.0.1:5173"
)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

// Origin dev (localhost / loopback / IP LAN nội bộ) ở mọi port — tránh phải cập nhật
// ALLOWED_ORIGINS mỗi khi Vite đổi port (strictPort: false) hoặc truy cập qua URL Network.
const isDevOrigin = (origin: string): boolean =>
  /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d{1,5})?$/
    .test(origin);

// Request không kèm Origin (curl/server-to-server) luôn được phép.
const isAllowedOrigin = (origin: string): boolean =>
  !origin || allowedOrigins.includes(origin) || isDevOrigin(origin);

function jsonResponse(
  request: Request,
  body: unknown,
  status = 200,
): Response {
  const headers = new Headers({
    "Content-Type": "application/json",
    "Vary": "Origin",
  });
  const origin = request.headers.get("origin") ?? "";
  if (origin && isAllowedOrigin(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }
  headers.set("Access-Control-Allow-Headers", "authorization, apikey, content-type, x-client-info");
  headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  return new Response(JSON.stringify(body), { status, headers });
}

function emptyResponse(request: Request, status = 204): Response {
  const response = jsonResponse(request, {}, 200);
  return new Response(null, { status, headers: response.headers });
}

function requireConfig(): void {
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    throw new ApiError(503, "Supabase API is not configured");
  }
}

async function supabaseRequest(
  method: string,
  resource: string,
  options: {
    params?: Record<string, string>;
    payload?: unknown;
    prefer?: string;
    headers?: Record<string, string>;
    includeCount?: boolean;
    includeResponseBody?: boolean;
    mapError?: (status: number, responseText: string) => ApiError | null;
  } = {},
): Promise<unknown> {
  const url = new URL(`${supabaseUrl.replace(/\/+$/, "")}/rest/v1/${resource}`);
  for (const [key, value] of Object.entries(options.params ?? {})) {
    url.searchParams.set(key, value);
  }

  const headers = new Headers({
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    Accept: "application/json",
  });
  if (options.payload !== undefined) headers.set("Content-Type", "application/json");
  if (options.prefer) headers.set("Prefer", options.prefer);
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    headers.set(name, value);
  }

  const response = await fetch(url, {
    method,
    headers,
    body: options.payload === undefined ? undefined : JSON.stringify(options.payload),
  });
  const text = await response.text();
  if (!response.ok) {
    console.error("POSTGREST ERROR:", {
      method,
      resource,
      status: response.status,
      body: text,
    });
    const mappedError = options.mapError?.(response.status, text);
    if (mappedError) throw mappedError;
    if (options.includeResponseBody) {
      throw new PostgrestApiError(response.status, text);
    }
    if (response.status === 404) throw new ApiError(404, "Record not found");
    if (response.status === 400 || response.status === 409) {
      throw new ApiError(409, "Request conflicts with the current database state");
    }
    throw new ApiError(502, "Supabase data service failed");
  }
  if (!text) return options.includeCount ? { data: null, count: 0 } : null;
  let data: unknown;
  try {
    data = JSON.parse(text) as unknown;
  } catch {
    throw new ApiError(502, "Supabase returned invalid data");
  }
  if (!options.includeCount) return data;

  const contentRange = response.headers.get("content-range");
  const countText = contentRange?.split("/")[1];
  const count = countText && countText !== "*" ? Number(countText) : NaN;
  if (!Number.isFinite(count)) {
    throw new ApiError(502, "Supabase returned an invalid row count");
  }
  return { data, count };
}

async function getCurrentEmployee(request: Request): Promise<AuthenticatedEmployee> {
  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) throw new ApiError(401, "Not authenticated");

  const response = await fetch(`${supabaseUrl.replace(/\/+$/, "")}/auth/v1/user`, {
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${token}`,
    },
  });
  if (!response.ok) throw new ApiError(401, "Invalid or expired session");

  const authUser: unknown = await response.json();
  if (!isRecord(authUser) || !isRecord(authUser.app_metadata)) {
    throw new ApiError(401, "Invalid session identity");
  }
  const msnv = authUser.app_metadata.msnv;
  if (typeof msnv !== "string" || !msnv) {
    throw new ApiError(401, "Invalid session identity");
  }

  const rows = await supabaseRequest("GET", "employees", {
    params: {
      select: "msnv,ho_ten,status,role,role_group,phong_ban,chuc_vu,email,supabase_auth_id",
      msnv: `eq.${msnv}`,
      limit: "1",
    },
  });
  if (!Array.isArray(rows) || !rows[0]) {
    throw new ApiError(401, "Employee is inactive or unavailable");
  }
  const employee = rows[0] as Employee;
  if (employee.status !== "active") {
    throw new ApiError(401, "Employee is inactive or unavailable");
  }
  if (employee.supabase_auth_id && employee.supabase_auth_id !== authUser.id) {
    throw new ApiError(401, "Session does not belong to this employee");
  }

  return {
    msnv,
    role: (employee.role ?? "user").toLocaleLowerCase(),
    role_group: (employee.role_group ?? "").toLocaleLowerCase(),
    employee,
  };
}

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireRecord(value: unknown, message = "Invalid request body"): JsonRecord {
  if (!isRecord(value)) throw new ApiError(422, message);
  return value;
}

function asString(value: unknown, field: string, maxLength = 4000): string {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength) {
    throw new ApiError(422, `Invalid ${field}`);
  }
  return value.trim();
}

function isAdmin(user: AuthenticatedEmployee): boolean {
  return user.msnv === "1118" || user.role === "admin" || user.role_group === "admin";
}

function isManager(user: AuthenticatedEmployee): boolean {
  return isAdmin(user) ||
    ["manager", "duyệt", "quản lý"].includes(user.role) ||
    ["manager", "duyệt", "quản lý"].includes(user.role_group);
}

function requireAdmin(user: AuthenticatedEmployee): void {
  if (!isAdmin(user)) throw new ApiError(403, "Administrator role is required");
}

function deviceAuditHeaders(request: Request): Record<string, string> {
  const headers: Record<string, string> = {};
  const userAgent = request.headers.get("user-agent");
  const origin = request.headers.get("origin");
  if (userAgent) headers["x-client-user-agent"] = userAgent;
  if (origin) headers["x-client-origin"] = origin;
  return headers;
}

async function getPermissions(
  msnv: string,
  module: string,
): Promise<Record<string, boolean>> {
  const rows = await supabaseRequest("GET", "user_permissions", {
    params: {
      select: "can_view,can_add,can_edit,can_delete,can_approve,can_export",
      msnv: `eq.${msnv}`,
      module_key: `eq.${module}`,
      limit: "1",
    },
  });
  if (!Array.isArray(rows) || !rows[0]) return {};
  const row = rows[0] as JsonRecord;
  return {
    can_view: row.can_view === true,
    can_add: row.can_add === true,
    can_edit: row.can_edit === true,
    can_delete: row.can_delete === true,
    can_approve: row.can_approve === true,
    can_export: row.can_export === true,
  };
}

async function requirePermission(
  user: AuthenticatedEmployee,
  module: string,
  action: string,
): Promise<void> {
  if (isAdmin(user)) return;
  const permissions = await getPermissions(user.msnv, module);
  const allowed = action === "can_view"
    ? Object.values(permissions).some(Boolean)
    : permissions[action] === true;
  if (!allowed) throw new ApiError(403, "Insufficient permissions");
}

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new ApiError(400, "Invalid JSON request body");
  }
}

function publicEmployee(
  employee: Employee,
): Omit<Employee, "password_hash" | "supabase_auth_id"> {
  const {
    password_hash: _passwordHash,
    supabase_auth_id: _authUserId,
    ...safeEmployee
  } = employee;
  return safeEmployee;
}

const documentModules: Record<string, string> = {
  IN: "nhap_kho",
  OUT: "xuat_kho",
  TRANSFER: "chuyen_kho",
  OIL_OUT: "xuat_dau",
  ADJUSTMENT: "kiem_ke_kho",
  INVENTORY: "kiem_ke_kho",
};

async function routeRequest(
  request: Request,
  user: AuthenticatedEmployee,
  path: URL,
): Promise<Response> {
  const method = request.method.toUpperCase();
  const pathname = path.pathname.replace(/\/+$/, "") || "/";
  const segments = pathname.split("/").filter(Boolean);

  if (method === "GET" && pathname === "/auth/me") {
    return jsonResponse(request, publicEmployee(user.employee));
  }

  if (method === "GET" && pathname === "/auth/permissions") {
    const rows = await supabaseRequest("GET", "user_permissions", {
      params: {
        select: "module_key,can_view,can_add,can_edit,can_delete,can_approve,can_export",
        msnv: `eq.${user.msnv}`,
      },
    });
    if (!Array.isArray(rows)) throw new ApiError(502, "Invalid permission data");
    const permissions: Record<string, JsonRecord> = {};
    for (const row of rows as JsonRecord[]) {
      if (typeof row.module_key !== "string") continue;
      permissions[row.module_key] = {
        view: row.can_view === true,
        add: row.can_add === true,
        edit: row.can_edit === true,
        delete: row.can_delete === true,
        approve: row.can_approve === true,
        export: row.can_export === true,
      };
    }
    if (isAdmin(user)) {
      for (const module of Object.keys(permissions)) {
        permissions[module] = {
          view: true,
          add: true,
          edit: true,
          delete: true,
          approve: true,
          export: true,
        };
      }
    }
    return jsonResponse(request, permissions);
  }

  if (segments[0] === "api" && segments[1] === "employees") {
    requireAdmin(user);
    const employeeId = segments[2] ? decodeURIComponent(segments[2]) : null;
    if (method === "GET" && !employeeId) {
      const includeInactive = path.searchParams.get("includeInactive") === "true";
      const params: Record<string, string> = {
        select: "msnv,ho_ten,status,role,role_group,phong_ban,chuc_vu,email,dien_thoai,last_login,created_at,updated_at",
        order: "msnv.asc",
      };
      if (!includeInactive) params.status = "eq.active";
      const rows = await supabaseRequest("GET", "employees", { params });
      if (!Array.isArray(rows)) throw new ApiError(502, "Invalid employee response");
      return jsonResponse(request, rows);
    }
    if (method === "GET" && employeeId) {
      const rows = await supabaseRequest("GET", "employees", {
        params: {
          select: "msnv,ho_ten,status,role,role_group,phong_ban,chuc_vu,email,dien_thoai,last_login,created_at,updated_at",
          msnv: `eq.${employeeId}`,
          limit: "1",
        },
      });
      if (!Array.isArray(rows) || !rows[0]) throw new ApiError(404, "Employee not found");
      return jsonResponse(request, rows[0]);
    }
    if (method === "POST" && !employeeId) {
      const body = requireRecord(await readJson(request));
      const msnv = asString(body.msnv, "msnv", 200).toUpperCase();
      const name = asString(body.ho_ten, "ho_ten", 250);
      const password = asString(body.password, "password", 256);
      const passwordHash = await bcrypt.hash(password, 12);
      const payload = {
        msnv,
        ho_ten: name,
        password_hash: passwordHash,
        status: typeof body.status === "string" ? body.status : "active",
        role: typeof body.role === "string" ? body.role : "user",
        role_group: typeof body.role_group === "string" ? body.role_group : null,
        phong_ban: typeof body.phong_ban === "string" ? body.phong_ban : null,
        chuc_vu: typeof body.chuc_vu === "string" ? body.chuc_vu : null,
        email: typeof body.email === "string" ? body.email : null,
        dien_thoai: typeof body.dien_thoai === "string" ? body.dien_thoai : null,
      };
      const rows = await supabaseRequest("POST", "employees", {
        params: { select: "msnv,ho_ten,status,role,role_group,phong_ban,chuc_vu,email,dien_thoai" },
        payload,
        prefer: "return=representation",
      });
      if (!Array.isArray(rows) || !rows[0]) throw new ApiError(502, "Employee was not created");
      return jsonResponse(request, rows[0], 201);
    }
    if (method === "PATCH" && employeeId) {
      const body = requireRecord(await readJson(request));
      if (employeeId === "1118" && body.status === "inactive") {
        throw new ApiError(403, "Cannot deactivate the protected admin");
      }
      const payload: JsonRecord = {};
      const fields = [
        "ho_ten",
        "status",
        "role",
        "role_group",
        "phong_ban",
        "chuc_vu",
        "email",
        "dien_thoai",
      ];
      for (const field of fields) {
        if (field in body) payload[field] = body[field];
      }
      if (typeof body.password === "string" && body.password) {
        payload.password_hash = await bcrypt.hash(body.password, 12);
      }
      if (Object.keys(payload).length === 0) throw new ApiError(422, "No employee fields to update");
      const rows = await supabaseRequest("PATCH", "employees", {
        params: { msnv: `eq.${employeeId}`, select: "msnv,ho_ten,status,role,role_group,phong_ban,chuc_vu,email,dien_thoai" },
        payload,
        prefer: "return=representation",
      });
      if (!Array.isArray(rows) || !rows[0]) throw new ApiError(404, "Employee not found");
      return jsonResponse(request, rows[0]);
    }
    if (method === "POST" && employeeId && segments[3] === "reset-password") {
      if (employeeId === "1118" && user.msnv !== "1118") {
        throw new ApiError(403, "Cannot reset the protected admin password");
      }
      const body = await readJson(request);
      const password = isRecord(body) && typeof body.password === "string"
        ? body.password
        : employeeId;
      const rows = await supabaseRequest("PATCH", "employees", {
        params: { msnv: `eq.${employeeId}`, select: "msnv" },
        payload: { password_hash: await bcrypt.hash(password, 12) },
        prefer: "return=representation",
      });
      if (!Array.isArray(rows) || !rows[0]) throw new ApiError(404, "Employee not found");
      return emptyResponse(request);
    }
    if (method === "DELETE" && employeeId) {
      if (employeeId === "1118") throw new ApiError(403, "Cannot delete the protected admin");
      await supabaseRequest("PATCH", "employees", {
        params: { msnv: `eq.${employeeId}` },
        payload: { status: "inactive" },
        prefer: "return=minimal",
      });
      return emptyResponse(request);
    }
  }

  if (segments[0] === "api" && segments[1] === "user-permissions") {
    const msnv = segments[2] ? decodeURIComponent(segments[2]) : user.msnv;
    if (method === "GET" && msnv !== user.msnv) requireAdmin(user);
    if (method !== "GET") requireAdmin(user);

    if (method === "GET" && !segments[2]) {
      requireAdmin(user);
      const rows = await supabaseRequest("GET", "user_permissions", {
        params: { select: "*", order: "msnv.asc,module_key.asc" },
      });
      if (!Array.isArray(rows)) throw new ApiError(502, "Invalid permission response");
      return jsonResponse(request, rows);
    }

    if (method === "GET" && segments[2]) {
      const rows = await supabaseRequest("GET", "user_permissions", {
        params: { select: "*", msnv: `eq.${msnv}` },
      });
      if (!Array.isArray(rows)) throw new ApiError(502, "Invalid permission response");
      return jsonResponse(request, rows);
    }

    if ((method === "PUT" || method === "POST") && segments[2]) {
      if (user.msnv !== "1118") {
        throw new ApiError(403, "Only employee 1118 may delete records");
      }
      const body = requireRecord(await readJson(request));
      const permissions = isRecord(body.permissions) ? body.permissions : body;
      const now = new Date().toISOString();
      const rows = Object.entries(permissions).map(([module_key, value]) => {
        if (!isRecord(value)) throw new ApiError(422, "Invalid permission data");
        return {
          msnv,
          module_key,
          can_view: value.view === true || value.can_view === true,
          can_add: value.add === true || value.can_add === true,
          can_edit: value.edit === true || value.can_edit === true,
          can_delete: value.delete === true || value.can_delete === true,
          can_approve: value.approve === true || value.can_approve === true,
          can_export: value.export === true || value.can_export === true,
          updated_at: now,
        };
      });
      await supabaseRequest("DELETE", "user_permissions", {
        params: { msnv: `eq.${msnv}` },
        prefer: "return=minimal",
      });
      if (rows.length) {
        await supabaseRequest("POST", "user_permissions", {
          payload: rows,
          prefer: "return=minimal",
        });
      }
      return emptyResponse(request);
    }
  }

  if (segments[0] === "api" && segments[1] === "reports" && segments[2]) {
    const kind = segments[2];
    const config = kind === "maintenance"
      ? { table: "maintenance_reports", module: "nhat_ky_bao_tri" }
      : kind === "qc"
      ? { table: "qc_reports", module: "nhat_ky_qc" }
      : null;
    if (!config) throw new ApiError(404, "Report type not found");
    const reportId = segments[3] ? decodeURIComponent(segments[3]) : null;
    const permissions = await getPermissions(user.msnv, config.module);
    if (isAdmin(user)) {
      Object.assign(permissions, {
        can_view: true,
        can_add: true,
        can_edit: true,
        can_delete: true,
        can_approve: true,
      });
    }

    if (method === "GET" && !reportId) {
      await requirePermission(user, config.module, "can_view");
      const rows = await supabaseRequest("GET", config.table, {
        params: { select: "*", order: "ngay.desc" },
      });
      if (!Array.isArray(rows)) throw new ApiError(502, "Invalid report response");
      return jsonResponse(request, rows);
    }
    if (method === "POST" && !reportId) {
      const records = await readJson(request);
      if (!Array.isArray(records) || records.length < 1 || records.length > 250) {
        throw new ApiError(422, "Provide between 1 and 250 report records");
      }
      const now = new Date().toISOString();
      for (const raw of records) {
        if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id.trim() || raw.id.length > 200) {
          throw new ApiError(422, "Invalid report record");
        }
        const existingRows = await supabaseRequest("GET", config.table, {
          params: { select: "id,created_at,created_by", id: `eq.${raw.id}`, limit: "1" },
        });
        if (!Array.isArray(existingRows)) throw new ApiError(502, "Invalid report lookup response");
        const existing = existingRows[0] as JsonRecord | undefined;
        if (existing ? !permissions.can_edit : !permissions.can_add) {
          throw new ApiError(403, "Insufficient report permissions");
        }
        const payload = {
          ...raw,
          created_at: existing?.created_at ?? now,
          created_by: existing?.created_by ?? user.msnv,
          updated_at: now,
        };
        await supabaseRequest("POST", config.table, {
          params: { on_conflict: "id" },
          payload,
          prefer: "resolution=merge-duplicates,return=minimal",
        });
      }
      return emptyResponse(request);
    }
    if (method === "DELETE" && reportId) {
      if (!permissions.can_delete && !isAdmin(user)) {
        throw new ApiError(403, "Insufficient report permissions");
      }
      await supabaseRequest("DELETE", config.table, {
        params: { id: `eq.${reportId}` },
        prefer: "return=minimal",
      });
      return emptyResponse(request);
    }
  }

  if (pathname === "/api/progress-tracking" && method === "GET") {
    const rows = await supabaseRequest("GET", "progress_tracking", {
      params: { select: "*", order: "updated_at.desc" },
    });
    if (!Array.isArray(rows)) throw new ApiError(502, "Invalid progress data response");
    return jsonResponse(request, rows);
  }
  if (segments[0] === "api" && segments[1] === "progress-tracking" && segments[2]) {
    if (!isManager(user)) throw new ApiError(403, "Insufficient permissions to edit production progress");
    const entryId = decodeURIComponent(segments[2]);
    if (method === "PUT") {
      const body = requireRecord(await readJson(request));
      if (body.id !== entryId) throw new ApiError(422, "Progress record ID does not match the URL");
      await supabaseRequest("POST", "progress_tracking", {
        params: { on_conflict: "id" },
        payload: body,
        prefer: "resolution=merge-duplicates,return=minimal",
      });
      return emptyResponse(request);
    }
    if (method === "DELETE") {
      await supabaseRequest("DELETE", "progress_tracking", {
        params: { id: `eq.${entryId}` },
        prefer: "return=minimal",
      });
      return emptyResponse(request);
    }
  }

  if (pathname === "/api/system-settings" && method === "GET") {
    requireAdmin(user);
    const rows = await supabaseRequest("GET", "system_settings", {
      params: { id: "eq.global", select: "settings,updated_at" },
    });
    if (!Array.isArray(rows)) throw new ApiError(502, "Invalid system settings response");
    return jsonResponse(request, {
      settings: rows[0]?.settings ?? null,
      updated_at: rows[0]?.updated_at ?? null,
    });
  }
  if (pathname === "/api/system-settings" && method === "PUT") {
    requireAdmin(user);
    const body = requireRecord(await readJson(request));
    if (!isRecord(body.settings)) throw new ApiError(422, "Invalid system settings");
    await supabaseRequest("POST", "system_settings", {
      params: { on_conflict: "id" },
      payload: {
        id: "global",
        settings: body.settings,
        updated_at: new Date().toISOString(),
      },
      prefer: "resolution=merge-duplicates,return=minimal",
    });
    return emptyResponse(request);
  }

  if (pathname === "/api/stock-movements" && method === "POST") {
    const body = requireRecord(await readJson(request));
    const kind = asString(body.kind, "kind", 40);
    const module = documentModules[kind];
    if (!module) throw new ApiError(422, "Unsupported stock movement kind");
    if (!isManager(user)) {
      throw new ApiError(403, "A manager or approver role is required to post stock movements");
    }
    await requirePermission(user, module, "can_approve");
    const quantity = Number(body.quantity);
    const unitCost = Number(body.unitCost ?? 0);
    const productId = asString(body.productId, "productId", 200);
    if (!Number.isFinite(quantity) || !Number.isFinite(unitCost) || unitCost < 0) {
      throw new ApiError(422, "Invalid stock movement quantity or unit cost");
    }
    if (kind === "ADJUSTMENT") {
      if (quantity === 0 || !body.warehouseId) throw new ApiError(422, "Adjustment requires a non-zero quantity and warehouse");
    } else if (quantity <= 0) {
      throw new ApiError(422, "Stock movement quantity must be greater than zero");
    }
    if (kind === "TRANSFER" && (!body.fromWarehouseId || !body.toWarehouseId || body.fromWarehouseId === body.toWarehouseId)) {
      throw new ApiError(422, "Transfer requires different source and destination warehouses");
    }
    if (kind !== "TRANSFER" && kind !== "ADJUSTMENT" && !body.warehouseId) {
      throw new ApiError(422, "Stock movement requires a warehouse");
    }

    const params: JsonRecord = {
      p_movement_kind: kind,
      p_product_id: productId,
      p_quantity: quantity,
      p_unit_cost: unitCost,
      p_created_by: user.msnv,
    };
    const optional: Record<string, string> = {
      warehouseId: "p_warehouse_id",
      fromWarehouseId: "p_from_warehouse_id",
      toWarehouseId: "p_to_warehouse_id",
      reference: "p_reference",
      legacyTransactionId: "p_legacy_transaction_id",
      notes: "p_notes",
      documentId: "p_document_id",
      documentLineId: "p_document_line_id",
      occurredAt: "p_occurred_at",
    };
    for (const [field, parameter] of Object.entries(optional)) {
      if (body[field] !== undefined && body[field] !== null) params[parameter] = body[field];
    }
    const functionName = kind === "ADJUSTMENT"
      ? "post_warehouse_movement"
      : "post_warehouse_movement_weighted_average";
    const result = await supabaseRequest("POST", `rpc/${functionName}`, {
      payload: params,
      headers: deviceAuditHeaders(request),
      mapError: (_status, responseText) =>
        /insufficient stock/i.test(responseText)
          ? new ApiError(
            409,
            kind === "TRANSFER"
              ? "Không đủ tồn kho tại kho xuất để chuyển hàng."
              : "Không đủ tồn kho tại kho được chọn để ghi sổ.",
          )
          : null,
    });
    if (!isRecord(result) || !Array.isArray(result.ledger_entry_ids)) {
      throw new ApiError(502, "Invalid stock movement response");
    }
    return jsonResponse(request, result);
  }

  if (
    segments.length === 2 &&
    segments[0] === "api" &&
    segments[1] === "cancel-document" &&
    method === "POST"
  ) {
    const body = requireRecord(await readJson(request));
    const documentId = asString(body.documentId, "documentId", 128);
    const reason = asString(body.reason, "reason", 1000);

    const rows = await supabaseRequest("GET", "stock_documents", {
      params: {
        select: "document_type",
        id: `eq.${documentId}`,
        limit: "1",
      },
      includeResponseBody: true,
    });
    if (!Array.isArray(rows) || !rows[0] || !isRecord(rows[0])) {
      throw new ApiError(404, "Stock document not found");
    }

    const documentType = String(rows[0].document_type ?? "");
    const module = documentModules[documentType];
    if (!module) throw new ApiError(422, "Unsupported stock document type");
    await requirePermission(user, module, "can_delete");

    await supabaseRequest("POST", "rpc/cancel_stock_document", {
      payload: {
        p_document_id: documentId,
        p_reason: reason,
      },
      includeResponseBody: true,
      headers: {
        ...deviceAuditHeaders(request),
        "x-client-msnv": user.msnv,
      },
      mapError: (_status, responseText) =>
        /insufficient stock/i.test(responseText)
          ? new ApiError(409, "Không thể hủy vì tồn kho hiện tại không đủ.")
          : null,
    });
    return jsonResponse(request, { cancelled: true });
  }

  if (
    method === "GET" &&
    segments.length === 2 &&
    segments[0] === "api" &&
    segments[1] === "audit-logs"
  ) {
    // Bảng audit_logs bị RLS chặn user thường -> đọc qua service role.
    await requirePermission(user, "audit_log", "can_view");

    const requestedLimit = Number(path.searchParams.get("limit") ?? 500);
    const requestedOffset = Number(path.searchParams.get("offset") ?? 0);
    if (!Number.isInteger(requestedLimit) || requestedLimit < 1) {
      throw new ApiError(422, "Invalid audit log limit");
    }
    if (!Number.isInteger(requestedOffset) || requestedOffset < 0) {
      throw new ApiError(422, "Invalid audit log offset");
    }

    const paged = path.searchParams.get("paged") === "true";
    const params: Record<string, string> = {
      select: "id,occurred_at,user_id,action,table_name,record_id",
      order: "occurred_at.desc,id.desc",
      limit: String(Math.min(requestedLimit, 1000)),
    };
    if (paged || requestedOffset > 0) params.offset = String(requestedOffset);

    const rows = await supabaseRequest("GET", "audit_logs", {
      params,
      prefer: paged ? "count=exact" : undefined,
      includeCount: paged,
    });
    const resultRows = paged && isRecord(rows) ? rows.data : rows;
    const count = paged && isRecord(rows) ? Number(rows.count) : undefined;
    if (!Array.isArray(resultRows)) throw new ApiError(502, "Invalid audit log response");
    if (paged && !Number.isFinite(count)) {
      throw new ApiError(502, "Invalid audit log total response");
    }
    return jsonResponse(request, paged ? { data: resultRows, count } : resultRows);
  }

  if (segments[0] === "api" && segments[1] === "stock-documents") {
    const documentId = segments[2] ? decodeURIComponent(segments[2]) : null;
    const workflow = segments[3] === "workflow";
    const documentPermissions = async (type: string, action: string) => {
      const module = documentModules[type];
      if (!module) throw new ApiError(422, "Unsupported stock document type");
      await requirePermission(user, module, action);
    };

    if (method === "GET" && !documentId) {
      const type = path.searchParams.get("documentType");
      let allowedTypes: string[] = [];
      if (type) {
        await documentPermissions(type, "can_view");
        allowedTypes = [type];
      } else {
        const reportPermissions = await getPermissions(user.msnv, "bao_cao_kho");
        if (isAdmin(user) || Object.values(reportPermissions).some(Boolean)) {
          allowedTypes = Object.keys(documentModules);
        } else {
          for (const [kind, module] of Object.entries(documentModules)) {
            const permissions = await getPermissions(user.msnv, module);
            if (Object.values(permissions).some(Boolean)) allowedTypes.push(kind);
          }
        }
        if (!allowedTypes.length) throw new ApiError(403, "Insufficient stock document permissions");
      }
      const paged = path.searchParams.get("paged") === "true";
      const requestedLimit = Number(path.searchParams.get("limit") ?? 100);
      const requestedOffset = Number(path.searchParams.get("offset") ?? 0);
      if (!Number.isInteger(requestedLimit) || requestedLimit < 1) {
        throw new ApiError(422, "Invalid stock document limit");
      }
      if (!Number.isInteger(requestedOffset) || requestedOffset < 0) {
        throw new ApiError(422, "Invalid stock document offset");
      }
      const params: Record<string, string> = {
        select: "*,stock_document_lines(*)",
        order: "created_at.desc,id.desc",
        limit: String(Math.min(requestedLimit, 1000)),
      };
      if (paged || requestedOffset > 0) params.offset = String(requestedOffset);
      params.document_type = type ? `eq.${type}` : `in.(${allowedTypes.join(",")})`;
      const workflowStatus = path.searchParams.get("workflowStatus");
      const warehouseId = path.searchParams.get("warehouseId");
      const fromDate = path.searchParams.get("fromDate");
      const toDate = path.searchParams.get("toDate");
      const isValidDateFilter = (value: string) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
        const parsedDate = new Date(`${value}T00:00:00.000Z`);
        return !Number.isNaN(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === value;
      };
      if ((fromDate && !isValidDateFilter(fromDate)) || (toDate && !isValidDateFilter(toDate))) {
        throw new ApiError(400, "Invalid date filter; expected YYYY-MM-DD");
      }
      const search = (path.searchParams.get("search") ?? "")
        .slice(0, 100)
        .replace(/[^\p{L}\p{N} .-]/gu, "")
        .replace(/\s+/g, " ")
        .trim();
      if (workflowStatus) params.workflow_status = `eq.${workflowStatus}`;
      if (warehouseId) params.warehouse_id = `eq.${warehouseId}`;
      if (search) {
        const searchPattern = `*${search}*`;
        params.or = [
          "reference_number",
          "project_id",
          "warehouse_id",
          "from_warehouse_id",
          "to_warehouse_id",
          "created_by",
          "supplier",
          "notes",
        ].map((column) => `${column}.ilike.${searchPattern}`).join(",");
        params.or = `(${params.or})`;
      }
      if (fromDate && toDate) {
        params.and = `(transaction_date.gte.${fromDate},transaction_date.lte.${toDate})`;
      } else if (fromDate) {
        params.transaction_date = `gte.${fromDate}`;
      } else if (toDate) {
        params.transaction_date = `lte.${toDate}`;
      }
      const rows = await supabaseRequest("GET", "stock_documents", {
        params,
        prefer: paged ? "count=exact" : undefined,
        includeCount: paged,
      });
      const resultRows = paged && isRecord(rows) ? rows.data : rows;
      const count = paged && isRecord(rows) ? Number(rows.count) : undefined;
      if (!Array.isArray(resultRows)) throw new ApiError(502, "Invalid stock document response");
      if (paged && !Number.isFinite(count)) {
        throw new ApiError(502, "Invalid stock document count response");
      }
      const normalizedRows = resultRows.map((row) => {
        if (!isRecord(row)) return row;
        const normalized = { ...row };
        const lines = Array.isArray(normalized.stock_document_lines)
          ? normalized.stock_document_lines
          : [];
        delete normalized.stock_document_lines;
        normalized.lines = lines.sort((left, right) => {
          if (!isRecord(left) || !isRecord(right)) return 0;
          return Number(left.line_no ?? 0) - Number(right.line_no ?? 0);
        });
        return normalized;
      });
      return jsonResponse(
        request,
        paged ? { data: normalizedRows, count } : normalizedRows
      );
    }

    if (method === "POST" && !documentId) {
      const body = requireRecord(await readJson(request));
      const type = asString(body.documentType, "documentType", 40);
      await documentPermissions(type, "can_add");
      if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 500) {
        throw new ApiError(422, "At least one document line is required");
      }
      const lines = body.lines.map((value) => {
        const line = requireRecord(value);
        const quantity = Number(line.quantity);
        const unitCost = Number(line.unitCost ?? 0);
        if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitCost) || unitCost < 0) {
          throw new ApiError(422, "Invalid document line quantity or cost");
        }
        return {
          line_no: line.lineNo,
          product_id: asString(line.productId, "productId", 200),
          quantity,
          unit: line.unit ?? null,
          unit_cost: unitCost,
          total_value: line.totalValue ?? quantity * unitCost,
          notes: line.notes ?? null,
          machine_id: line.machineId ?? null,
          project_id: line.projectId ?? null,
        };
      });
      const document = {
        id: body.id ?? null,
        document_type: type,
        reference_number: asString(body.referenceNumber, "referenceNumber", 200),
        transaction_date: body.transactionDate ?? null,
        warehouse_id: body.warehouseId ?? null,
        from_warehouse_id: body.fromWarehouseId ?? null,
        to_warehouse_id: body.toWarehouseId ?? null,
        supplier: body.supplier ?? null,
        project_id: body.projectId ?? null,
        metadata: isRecord(body.metadata) ? body.metadata : {},
        notes: body.notes ?? null,
        created_by: user.msnv,
      };
      const result = await supabaseRequest("POST", "rpc/create_stock_document", {
        payload: { p_document: document, p_lines: lines },
      });
      if (typeof result !== "string" || !result) throw new ApiError(502, "Invalid stock document response");
      return jsonResponse(request, { documentId: result }, 201);
    }

    if (!documentId) throw new ApiError(404, "Route not found");
    const existingRows = await supabaseRequest("GET", "stock_documents", {
      params: { select: "document_type", id: `eq.${documentId}`, limit: "1" },
    });
    if (!Array.isArray(existingRows) || !existingRows[0]) throw new ApiError(404, "Stock document not found");
    const documentType = String((existingRows[0] as JsonRecord).document_type ?? "");

    if (method === "POST" && segments[3] === "post") {
      await documentPermissions(documentType, "can_approve");
      if (!isManager(user)) {
        throw new ApiError(403, "A manager or approver role is required to post stock documents");
      }
      const result = await supabaseRequest("POST", "rpc/post_stock_document_atomic", {
        payload: { p_document_id: documentId },
        includeResponseBody: true,
        headers: {
          ...deviceAuditHeaders(request),
          "x-client-msnv": user.msnv,
        },
        mapError: (_status, responseText) =>
          /insufficient stock/i.test(responseText)
            ? new ApiError(409, "Không đủ tồn kho để ghi sổ phiếu kho.")
            : null,
      });
      if (!isRecord(result) || result.success !== true) {
        throw new ApiError(502, "Invalid stock document posting response");
      }
      return jsonResponse(request, result);
    }

    if (method === "GET" && !workflow) {
      await documentPermissions(documentType, "can_view");
      const rows = await supabaseRequest("GET", "stock_documents", {
        params: {
          select: "*,stock_document_lines(*)",
          id: `eq.${documentId}`,
          limit: "1",
        },
      });
      if (!Array.isArray(rows) || !rows[0]) throw new ApiError(404, "Stock document not found");
      const record = rows[0] as JsonRecord;
      const lines = Array.isArray(record.stock_document_lines) ? record.stock_document_lines : [];
      delete record.stock_document_lines;
      lines.sort((left, right) => {
        if (!isRecord(left) || !isRecord(right)) return 0;
        return Number(left.line_no ?? 0) - Number(right.line_no ?? 0);
      });
      record.lines = lines;
      return jsonResponse(request, { document: record, lines });
    }

    if (method === "PUT" && !workflow) {
      await documentPermissions(documentType, "can_edit");
      const body = requireRecord(await readJson(request));
      const mapping: Record<string, string> = {
        transactionDate: "transaction_date",
        warehouseId: "warehouse_id",
        fromWarehouseId: "from_warehouse_id",
        toWarehouseId: "to_warehouse_id",
        supplier: "supplier",
        projectId: "project_id",
        metadata: "metadata",
        notes: "notes",
      };
      const document: JsonRecord = {};
      for (const [field, column] of Object.entries(mapping)) {
        if (field in body) document[column] = body[field];
      }
      const lines = body.lines === undefined
        ? null
        : Array.isArray(body.lines)
        ? body.lines.map((value) => {
          const line = requireRecord(value);
          const quantity = Number(line.quantity);
          const unitCost = Number(line.unitCost ?? 0);
          if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitCost) || unitCost < 0) {
            throw new ApiError(422, "Invalid document line quantity or cost");
          }
          return {
            line_no: line.lineNo,
            product_id: asString(line.productId, "productId", 200),
            quantity,
            unit: line.unit ?? null,
            unit_cost: unitCost,
            total_value: line.totalValue ?? quantity * unitCost,
            notes: line.notes ?? null,
            machine_id: line.machineId ?? null,
            project_id: line.projectId ?? null,
          };
        })
        : (() => { throw new ApiError(422, "Invalid document lines"); })();
      if (!Object.keys(document).length && lines === null) {
        throw new ApiError(422, "Provide at least one stock document field to update");
      }
      await supabaseRequest("POST", "rpc/update_stock_document", {
        payload: {
          p_document_id: documentId,
          p_document: document,
          p_lines: lines,
        },
      });
      return emptyResponse(request);
    }

    if (method === "POST" && workflow) {
      await documentPermissions(documentType, "can_approve");
      const body = requireRecord(await readJson(request));
      const status = asString(body.status, "status", 40);
      if (!["approved", "transferred", "received", "rejected", "posted"].includes(status)) {
        throw new ApiError(422, "Invalid stock document workflow status");
      }
      await supabaseRequest("POST", "rpc/update_stock_document_workflow", {
        payload: {
          p_document_id: documentId,
          p_status: status,
          p_actor: user.msnv,
          p_reason: body.reason ?? null,
        },
      });
      return emptyResponse(request);
    }

    if (method === "DELETE" && !workflow) {
      await documentPermissions(documentType, "can_delete");
      await supabaseRequest("POST", "rpc/delete_stock_document", {
        payload: { p_document_id: documentId },
      });
      return emptyResponse(request);
    }
  }

  if (segments[0] === "api" && segments[1] === "inventory-count" && segments[2] === "sessions") {
    const action = segments[4];
    const sessionId = segments[3] ? decodeURIComponent(segments[3]) : null;
    const requireCountPermission = (permission: string) =>
      requirePermission(user, "kiem_ke_kho", permission);

    if (method === "GET" && !sessionId) {
      await requireCountPermission("can_view");
      const paged = path.searchParams.get("paged") === "true";
      const requestedLimit = Number(path.searchParams.get("limit") ?? 100);
      const requestedOffset = Number(path.searchParams.get("offset") ?? 0);
      if (!Number.isInteger(requestedLimit) || requestedLimit < 1) {
        throw new ApiError(422, "Invalid inventory count limit");
      }
      if (!Number.isInteger(requestedOffset) || requestedOffset < 0) {
        throw new ApiError(422, "Invalid inventory count offset");
      }
      const params: Record<string, string> = {
        select: "id,warehouse_id,status,counted_at,posted_at,created_by,notes,created_at",
        order: "created_at.desc,id.desc",
        limit: String(Math.min(requestedLimit, 1000)),
      };
      if (paged || requestedOffset > 0) params.offset = String(requestedOffset);
      const warehouseId = path.searchParams.get("warehouseId");
      const status = path.searchParams.get("status");
      if (warehouseId) params.warehouse_id = `eq.${warehouseId}`;
      if (status) params.status = `eq.${status}`;
      const rows = await supabaseRequest("GET", "inventory_count_sessions", {
        params,
        prefer: paged ? "count=exact" : undefined,
        includeCount: paged,
      });
      const resultRows = paged && isRecord(rows) ? rows.data : rows;
      const count = paged && isRecord(rows) ? Number(rows.count) : undefined;
      if (!Array.isArray(resultRows)) throw new ApiError(502, "Invalid inventory count response");
      if (paged && !Number.isFinite(count)) {
        throw new ApiError(502, "Invalid inventory count total response");
      }
      return jsonResponse(request, paged ? { data: resultRows, count } : resultRows);
    }

    if (method === "POST" && !sessionId) {
      await requireCountPermission("can_add");
      const body = requireRecord(await readJson(request));
      const warehouseId = asString(body.warehouseId, "warehouseId", 200);
      if (!Array.isArray(body.lines) || !body.lines.length || body.lines.length > 500) {
        throw new ApiError(422, "At least one inventory count line is required");
      }
      const lines = body.lines.map((value) => {
        const line = requireRecord(value);
        const countedQty = Number(line.countedQty);
        if (!Number.isFinite(countedQty) || countedQty < 0) {
          throw new ApiError(422, "Invalid counted quantity");
        }
        return {
          product_id: asString(line.productId, "productId", 200),
          counted_qty: countedQty,
        };
      });
      const productIds = lines.map((line) => line.product_id);
      if (new Set(productIds).size !== productIds.length) {
        throw new ApiError(422, "Duplicate products are not allowed");
      }
      const quotedIds = productIds.map((id) => `"${id.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(",");
      const stockRows = await supabaseRequest("GET", "v_stock_on_hand", {
        params: {
          select: "product_id,quantity_on_hand",
          warehouse_id: `eq.${warehouseId}`,
          product_id: `in.(${quotedIds})`,
        },
      });
      if (!Array.isArray(stockRows)) throw new ApiError(502, "Invalid stock balance response");
      const quantities = new Map(
        stockRows.filter(isRecord).map((row) => [String(row.product_id), Number(row.quantity_on_hand)]),
      );
      const sessionRows = await supabaseRequest("POST", "inventory_count_sessions", {
        params: { select: "id" },
        payload: {
          warehouse_id: warehouseId,
          status: "planned",
          notes: typeof body.notes === "string" ? body.notes : null,
          created_by: user.msnv,
        },
        prefer: "return=representation",
      });
      if (!Array.isArray(sessionRows) || !sessionRows[0] || !isRecord(sessionRows[0])) {
        throw new ApiError(502, "Invalid inventory count session response");
      }
      const id = sessionRows[0].id;
      if (typeof id !== "string") throw new ApiError(502, "Invalid inventory count session response");
      try {
        await supabaseRequest("POST", "inventory_count_lines", {
          payload: lines.map((line) => ({
            session_id: id,
            product_id: line.product_id,
            counted_qty: line.counted_qty,
            system_qty: quantities.get(line.product_id) ?? 0,
          })),
          prefer: "return=minimal",
        });
      } catch (insertError) {
        try {
          await supabaseRequest("DELETE", "inventory_count_sessions", {
            params: { id: `eq.${id}` },
            prefer: "return=minimal",
          });
        } catch (cleanupError) {
          console.error("Could not clean up inventory count after line insert failure", cleanupError);
        }
        throw insertError;
      }
      return jsonResponse(request, { sessionId: id }, 201);
    }

    if (method === "GET" && sessionId && !action) {
      await requireCountPermission("can_view");
      const rows = await supabaseRequest("GET", "inventory_count_sessions", {
        params: {
          select: "id,warehouse_id,status,counted_at,posted_at,created_by,notes,created_at",
          id: `eq.${sessionId}`,
          limit: "1",
        },
      });
      if (!Array.isArray(rows) || !rows[0]) throw new ApiError(404, "Inventory count not found");
      const lines = await supabaseRequest("GET", "inventory_count_lines", {
        params: {
          select: "id,session_id,product_id,counted_qty,system_qty,variance_qty",
          session_id: `eq.${sessionId}`,
        },
      });
      if (!Array.isArray(lines)) throw new ApiError(502, "Invalid inventory count lines response");
      return jsonResponse(request, { session: rows[0], lines });
    }

    if (method === "POST" && sessionId && action === "apply") {
      if (!isManager(user)) throw new ApiError(403, "A manager or approver role is required");
      await requirePermission(user, "kiem_ke_kho", "can_approve");
      const body = requireRecord(await readJson(request));
      const postedBy = asString(body.postedBy, "postedBy", 200);
      if (postedBy !== user.msnv) {
        throw new ApiError(403, "Posting employee must match the authenticated user");
      }
      const result = await supabaseRequest("POST", "rpc/post_inventory_count", {
        payload: { p_session_id: sessionId, p_posted_by: postedBy },
        headers: deviceAuditHeaders(request),
      });
      if (!isRecord(result)) throw new ApiError(502, "Invalid inventory count apply response");
      return jsonResponse(request, {
        adjustedLines: Number(result.entries_posted ?? 0),
      });
    }
  }

  throw new ApiError(404, "Route not found");
}

Deno.serve(async (req: Request): Promise<Response> => {
  console.log("🚨 HÀM ĐÃ ĐƯỢC GỌI:", req.method, req.url);
  if (req.method === "OPTIONS") return jsonResponse(req, {});
  const origin = req.headers.get("origin") ?? "";
  if (!isAllowedOrigin(origin)) {
    return jsonResponse(req, { error: "Origin is not allowed" }, 403);
  }

  let authenticatedUser: AuthenticatedEmployee | null = null;
  try {
    requireConfig();
    const requestUrl = new URL(req.url);
    const targetPath = requestUrl.searchParams.get("path");
    if (!targetPath) throw new ApiError(400, "Missing API path");
    const targetUrl = new URL(targetPath, "https://api.invalid");
    if (targetUrl.origin !== "https://api.invalid") {
      throw new ApiError(400, "Invalid API path");
    }
    if (shouldBlockForMaintenance(maintenanceMode, req.method, targetUrl.pathname)) {
      throw new ApiError(503, "Warehouse operations are temporarily unavailable for maintenance");
    }
    const user = await getCurrentEmployee(req);
    authenticatedUser = user;
    if (req.method === "DELETE" && user.msnv !== "1118") {
      throw new ApiError(403, "Only employee 1118 may delete records");
    }
    return await routeRequest(req, user, targetUrl);
  } catch (error) {
    if (error instanceof PostgrestApiError && authenticatedUser?.msnv === "1118") {
      return jsonResponse(req, {
        detail: "PostgREST Error",
        postgrest_error: error.responseText,
      }, error.status);
    }
    if (error instanceof ApiError) {
      return jsonResponse(req, { detail: error.message }, error.status);
    }
    console.error(
      "ERP API request failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return jsonResponse(req, { detail: "ERP API request failed" }, 500);
  }
});
