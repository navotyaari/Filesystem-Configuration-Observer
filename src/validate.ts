import type { Config, ServerConfig } from "./types.js";

function isServerConfig(value: unknown): value is ServerConfig {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.name === "string" &&
    typeof v.command === "string" &&
    Array.isArray(v.args) &&
    (v.args as unknown[]).every(arg => typeof arg === "string")
  );
}

export function isConfig(value: unknown): value is Config {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.name === "string" &&
    typeof v.version === "string" &&
    Array.isArray(v.servers) &&
    (v.servers as unknown[]).every(isServerConfig)
  );
}
