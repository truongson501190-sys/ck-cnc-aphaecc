type SupabaseKeySetName = "SUPABASE_PUBLISHABLE_KEYS";
type LegacySupabaseKeyName = "SUPABASE_ANON_KEY";

export function getSupabaseKey(
  keySetName: SupabaseKeySetName,
  legacyKeyName: LegacySupabaseKeyName,
): string {
  const keySetJson = Deno.env.get(keySetName);
  if (!keySetJson) return Deno.env.get(legacyKeyName) ?? "";

  const keySet: unknown = JSON.parse(keySetJson);
  if (!keySet || typeof keySet !== "object" || Array.isArray(keySet)) {
    throw new Error(`${keySetName} must be a JSON object`);
  }

  const defaultKey = (keySet as Record<string, unknown>).default;
  if (typeof defaultKey !== "string" || !defaultKey) {
    throw new Error(`${keySetName} does not contain a default key`);
  }

  return defaultKey;
}

export function getServiceRoleKey(): string {
  return Deno.env.get("ERP_SERVICE_ROLE_KEY") ?? "";
}
