import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readState, writeState } from "../src/state.js";
import * as fs from "node:fs/promises";
import * as nodePath from "node:path";
import * as os from "node:os";
import type { StateFile } from "../src/types.js";

const tmpDir = nodePath.join(os.tmpdir(), "fs-observer-state-test");
const statePath = nodePath.join(tmpDir, "state.json");

const sampleState: StateFile = {
  schemaVersion: 1,
  updatedAt: "2026-05-27T00:00:00.000Z",
  files: {
    "/test/app.config.json": {
      fingerprint: "sha256:abc123",
      lastSeenAt: "2026-05-27T00:00:00.000Z",
      config: {
        name: "test-app",
        version: "1.0.0",
        servers: [{ name: "main", command: "node", args: ["index.js"] }],
      },
    },
  },
};

describe("state", () => {
  beforeEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
    await fs.mkdir(tmpDir, { recursive: true });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("writes a StateFile and reads back identical data", async () => {
    await writeState(statePath, sampleState);
    const result = await readState(statePath);

    expect(result).toEqual(sampleState);
  });

  it("returns an empty state when the state file does not exist", async () => {
    const result = await readState(statePath);

    expect(result.schemaVersion).toBe(1);
    expect(result.files).toEqual({});
  });

  it("returns an empty state and emits a warning when the state file contains invalid JSON", async () => {
    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await fs.writeFile(statePath, "{ not valid json }");

    const result = await readState(statePath);

    expect(result.schemaVersion).toBe(1);
    expect(result.files).toEqual({});
    expect(stderrSpy).toHaveBeenCalled();
  });

  it("writes the state file to the specified path", async () => {
    await writeState(statePath, sampleState);

    await expect(fs.access(statePath)).resolves.toBeUndefined();
  });

  it("updatedAt in the written file is a valid ISO 8601 timestamp", async () => {
    await writeState(statePath, sampleState);
    const result = await readState(statePath);

    expect(() => new Date(result.updatedAt)).not.toThrow();
    expect(new Date(result.updatedAt).toISOString()).toBe(result.updatedAt);
  });

  it("schemaVersion is always 1", async () => {
    await writeState(statePath, sampleState);
    const result = await readState(statePath);

    expect(result.schemaVersion).toBe(1);
  });
});
