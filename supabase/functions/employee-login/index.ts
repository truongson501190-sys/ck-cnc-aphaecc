import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import bcrypt from "npm:bcryptjs@2.4.3";
import {
  getServiceRoleKey,
  getSupabaseKey,
} from "../_shared/supabaseKeys.ts";

interface Employee {
  msnv: string;
  ho_ten: string;
  status: string;
  role: string | null;
  role_group: string | null;
  phong_ban: string | null;
  chuc_vu: string | null;
  email: string | null;
  password_hash: string;
  supabase_auth_id: string | null;
}

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceRoleKey = getServiceRoleKey();
const anonKey = getSupabaseKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
const authSecret = Deno.env.get("EMPLOYEE_AUTH_SECRET") ?? "";
const allowedOrigins = (
  Deno.env.get("ALLOWED_ORIGINS") ??
  "https://ck-cnc-aphaecc.vercel.app,http://localhost:3000,http://localhost:3001,http://localhost:5173,http://127.0.0.1:3000,http://127.0.0.1:3001,http://127.0.0.1:5173,http://192.168.1.4:3000"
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

const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const authClient = createClient(supabaseUrl, anonKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function response(
  request: Request,
  body: unknown,
  status = 200,
): Response {
  const origin = request.headers.get("origin") ?? "";
  const headers = new Headers({
    "Content-Type": "application/json",
    "Vary": "Origin",
  });
  if (origin && isAllowedOrigin(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }
  headers.set("Access-Control-Allow-Headers", "authorization, apikey, content-type, x-client-info");
  headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  return new Response(JSON.stringify(body), { status, headers });
}

async function hmacPassword(msnv: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(authSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(msnv),
  );
  const hex = Array.from(new Uint8Array(signature), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
  return `CkCnc-${hex}`;
}

async function employeeEmail(msnv: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(msnv),
  );
  const hex = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
  return `employee-${hex}@auth.ckcnc.invalid`;
}

async function findAuthUserId(email: string): Promise<string | null> {
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({
      page,
      perPage: 1000,
    });
    if (error) throw error;
    const existing = data.users.find((user) => user.email === email);
    if (existing) return existing.id;
    if (data.users.length < 1000) return null;
  }
  throw new Error("Too many auth users to resolve employee identity");
}

async function getOrCreateAuthUser(
  employee: Employee,
  email: string,
  password: string,
): Promise<string> {
  let authUserId = employee.supabase_auth_id;

  if (authUserId) return authUserId;

  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { msnv: employee.msnv },
    user_metadata: { full_name: employee.ho_ten },
  });
  if (!error && data.user) {
    authUserId = data.user.id;
  } else {
    authUserId = await findAuthUserId(email);
    if (!authUserId) {
      if (error) throw error;
      throw new Error("Supabase Auth did not return the created user");
    }
    const { error: updateError } = await admin.auth.admin.updateUserById(
      authUserId,
      {
      password,
      app_metadata: { msnv: employee.msnv },
      user_metadata: { full_name: employee.ho_ten },
      },
    );
    if (updateError) throw updateError;
  }

  return authUserId;
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") return response(request, {});
  const origin = request.headers.get("origin") ?? "";
  if (!isAllowedOrigin(origin)) {
    return response(request, { error: "Origin is not allowed" }, 403);
  }
  if (request.method !== "POST") {
    return response(request, { error: "Method not allowed" }, 405);
  }
  if (!supabaseUrl || !serviceRoleKey || !anonKey || authSecret.length < 32) {
    console.error("Employee login function is missing required Supabase secrets");
    return response(request, { error: "Employee login is not configured" }, 503);
  }

  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== "object") {
      return response(request, { error: "Invalid login request" }, 400);
    }
    const { msnv, password } = body as Record<string, unknown>;
    if (
      typeof msnv !== "string" ||
      typeof password !== "string" ||
      !msnv.trim() ||
      !password ||
      msnv.length > 200 ||
      password.length > 256
    ) {
      return response(request, { error: "MSNV and password are required" }, 400);
    }

    const employeeCode = msnv.trim();
    const { data: employeeData, error: employeeError } = await admin
      .from("employees")
      .select(
        "msnv,ho_ten,status,role,role_group,phong_ban,chuc_vu,email,password_hash,supabase_auth_id",
      )
      .eq("msnv", employeeCode)
      .maybeSingle();

    if (employeeError) throw employeeError;
    const employee = employeeData as Employee | null;
    if (!employee || employee.status !== "active") {
      return response(request, { error: "MSNV hoặc mật khẩu không đúng" }, 401);
    }

    const isBcryptHash = /^\$2[aby]\$\d{2}\$/.test(employee.password_hash);
    const passwordMatches = isBcryptHash
      ? await bcrypt.compare(password, employee.password_hash)
      : password === employee.password_hash;
    if (!passwordMatches) {
      return response(request, { error: "MSNV hoặc mật khẩu không đúng" }, 401);
    }

    const authEmail = await employeeEmail(employee.msnv);
    const internalPassword = await hmacPassword(employee.msnv);
    const authUserId = await getOrCreateAuthUser(
      employee,
      authEmail,
      internalPassword,
    );

    if (
      authUserId !== employee.supabase_auth_id ||
      !isBcryptHash
    ) {
      const passwordHash = isBcryptHash
        ? employee.password_hash
        : await bcrypt.hash(password, 12);
      const { error: updateError } = await admin
        .from("employees")
        .update({
          supabase_auth_id: authUserId,
          password_hash: passwordHash,
        })
        .eq("msnv", employee.msnv);
      if (updateError) throw updateError;
    }

    const { data: sessionData, error: sessionError } = await authClient.auth
      .signInWithPassword({
        email: authEmail,
        password: internalPassword,
      });
    if (sessionError || !sessionData.session) {
      throw sessionError ?? new Error("Supabase Auth did not return a session");
    }

    return response(request, {
      session: sessionData.session,
      user: {
        msnv: employee.msnv,
        ho_ten: employee.ho_ten,
        status: employee.status,
        role: employee.role,
        role_group: employee.role_group,
        phong_ban: employee.phong_ban,
        chuc_vu: employee.chuc_vu,
        email: employee.email,
      },
    });
  } catch (error) {
    console.error(
      "Employee login failed:",
      error instanceof Error ? error.stack ?? error.message : "unknown error",
    );
    return response(request, { error: "Không thể đăng nhập lúc này" }, 503);
  }
});
