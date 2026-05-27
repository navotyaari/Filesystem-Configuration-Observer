import { describe, it, expect } from "vitest";
import { computeFingerprint } from "../src/fingerprint.js";

describe("computeFingerprint", () => {
  it("produces the same fingerprint for identical content", () => {
    const content = Buffer.from("hello world");
    expect(computeFingerprint(content)).toBe(computeFingerprint(content));
  });

  it("produces different fingerprints for different content", () => {
    const a = computeFingerprint(Buffer.from("foo"));
    const b = computeFingerprint(Buffer.from("bar"));
    expect(a).not.toBe(b);
  });

  it("always starts with 'sha256:'", () => {
    const result = computeFingerprint(Buffer.from("some content"));
    expect(result.startsWith("sha256:")).toBe(true);
  });

  it("handles an empty buffer without throwing", () => {
    const result = computeFingerprint(Buffer.alloc(0));
    expect(result.startsWith("sha256:")).toBe(true);
    expect(result.length).toBeGreaterThan("sha256:".length);
  });
});
