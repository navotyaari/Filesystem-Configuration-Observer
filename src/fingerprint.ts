import { createHash } from "node:crypto";

export function computeFingerprint(content: Buffer): string {
  const hex = createHash("sha256").update(content).digest("hex");
  return `sha256:${hex}`;
}
