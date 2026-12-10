const writeMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function isMaintenanceMode(value: string | undefined): boolean {
  return value?.trim().toLowerCase() === "true";
}

export function shouldBlockForMaintenance(
  maintenanceMode: boolean,
  method: string,
  pathname: string,
): boolean {
  if (!maintenanceMode) return false;

  const normalizedMethod = method.toUpperCase();
  if (!writeMethods.has(normalizedMethod)) return false;

  const segments = pathname.replace(/\/+$/, "").split("/").filter(Boolean);
  if (segments[0] !== "api") return false;

  return ["stock-movements", "stock-documents", "cancel-document"].includes(segments[1]) ||
    (segments[1] === "inventory-count" && segments[2] === "sessions");
}
