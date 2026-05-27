import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { emitRecord, emitError } from "../src/emitter.js";
import type { DiscoveredRecord, ErrorRecord } from "../src/types.js";

const discoveredRecord: DiscoveredRecord = {
  schemaVersion: 1,
  type: "discovered",
  source: "crawl",
  path: "/test/config.json",
  timestamp: "2026-05-27T00:00:00.000Z",
  fingerprint: "sha256:abc123def456",
  config: {
    name: "test-app",
    version: "1.0.0",
    servers: [{ name: "main", command: "node", args: ["index.js"] }],
  },
};

const errorRecord: ErrorRecord = {
  type: "error",
  path: "/test/bad.json",
  timestamp: "2026-05-27T00:00:00.000Z",
  reason: "invalid_json",
};

describe("emitter", () => {
  let stdoutSpy: ReturnType<typeof vi.spyOn>;
  let stderrSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("writes a DiscoveredRecord to stdout as a single line of JSON followed by a newline", () => {
    emitRecord(discoveredRecord);

    expect(stdoutSpy).toHaveBeenCalledTimes(1);
    const written = stdoutSpy.mock.calls[0][0] as string;
    expect(written.endsWith("\n")).toBe(true);
    expect(() => JSON.parse(written.trimEnd())).not.toThrow();
  });

  it("stdout output is valid NDJSON — each line is parseable as JSON", () => {
    emitRecord(discoveredRecord);
    emitRecord(discoveredRecord);

    const lines = (stdoutSpy.mock.calls as [string][]).map(([line]) => line.trimEnd());
    for (const line of lines) {
      expect(() => JSON.parse(line)).not.toThrow();
    }
  });

  it("emitted record contains all required base fields", () => {
    emitRecord(discoveredRecord);

    const written = stdoutSpy.mock.calls[0][0] as string;
    const parsed = JSON.parse(written.trimEnd());
    expect(parsed).toMatchObject({
      schemaVersion: 1,
      type: expect.any(String),
      source: expect.any(String),
      path: expect.any(String),
      timestamp: expect.any(String),
    });
  });

  it("writes an ErrorRecord to stderr", () => {
    emitError(errorRecord);

    expect(stderrSpy).toHaveBeenCalledTimes(1);
    const written = stderrSpy.mock.calls[0][0] as string;
    expect(() => JSON.parse(written.trimEnd())).not.toThrow();
  });

  it("never writes to stdout when emitting an error", () => {
    emitError(errorRecord);

    expect(stdoutSpy).not.toHaveBeenCalled();
  });

  it("never writes to stderr when emitting a valid record", () => {
    emitRecord(discoveredRecord);

    expect(stderrSpy).not.toHaveBeenCalled();
  });
});
