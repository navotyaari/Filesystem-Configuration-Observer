import type { Config } from "./types.js";

export function isConfig(value: unknown): value is Config {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.name === "string" &&
    typeof v.version === "string" &&
    Array.isArray(v.servers)
  );
}
