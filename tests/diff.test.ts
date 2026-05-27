import { describe, it, expect } from "vitest";
import { computeDiff } from "../src/diff.js";
import type { Config } from "../src/types.js";

type FreshFile = { fingerprint: string; config: Config };

// StateEntry will need a config field added to types.ts before implementing
// diff.ts. These tests assume StateEntry includes config so that ModifiedRecord
// can carry previousConfig.
interface StateEntryFull {
  fingerprint: string;
  lastSeenAt: string;
  config: Config;
}

interface StateFileFull {
  schemaVersion: 1;
  updatedAt: string;
  files: Record<string, StateEntryFull>;
}

const timestamp = "2026-05-27T00:00:00.000Z";
const path = "/test/config.json";
const otherPath = "/test/other.json";

const configV1: Config = {
  name: "app",
  version: "1.0.0",
  servers: [{ name: "main", command: "node", args: ["index.js"] }],
};

const configV2: Config = {
  name: "app",
  version: "2.0.0",
  servers: [{ name: "main", command: "node", args: ["server.js"] }],
};

const fingerprintV1 = "sha256:aaaa";
const fingerprintV2 = "sha256:bbbb";

const emptyState: StateFileFull = {
  schemaVersion: 1,
  updatedAt: timestamp,
  files: {},
};

const stateWithOneFile: StateFileFull = {
  schemaVersion: 1,
  updatedAt: timestamp,
  files: {
    [path]: { fingerprint: fingerprintV1, lastSeenAt: timestamp, config: configV1 },
  },
};

describe("computeDiff", () => {
  it("emits a created event for a file in the fresh crawl but not in persisted state", () => {
    const fresh = new Map<string, FreshFile>([[path, { fingerprint: fingerprintV1, config: configV1 }]]);
    const results = computeDiff(emptyState, fresh);

    expect(results).toHaveLength(1);
    expect(results[0].type).toBe("created");
    expect(results[0].path).toBe(path);
  });

  it("emits a deleted event for a file in persisted state but not in the fresh crawl", () => {
    const fresh = new Map<string, FreshFile>();
    const results = computeDiff(stateWithOneFile, fresh);

    expect(results).toHaveLength(1);
    expect(results[0].type).toBe("deleted");
    expect(results[0].path).toBe(path);
  });

  it("emits a modified event when fingerprints differ", () => {
    const fresh = new Map<string, FreshFile>([[path, { fingerprint: fingerprintV2, config: configV2 }]]);
    const results = computeDiff(stateWithOneFile, fresh);

    expect(results).toHaveLength(1);
    expect(results[0].type).toBe("modified");
  });

  it("emits nothing when the fingerprint is unchanged", () => {
    const fresh = new Map<string, FreshFile>([[path, { fingerprint: fingerprintV1, config: configV1 }]]);
    const results = computeDiff(stateWithOneFile, fresh);

    expect(results).toHaveLength(0);
  });

  it("modified record includes both fingerprint and previousFingerprint", () => {
    const fresh = new Map<string, FreshFile>([[path, { fingerprint: fingerprintV2, config: configV2 }]]);
    const results = computeDiff(stateWithOneFile, fresh);
    const record = results[0];

    expect(record.type).toBe("modified");
    if (record.type === "modified") {
      expect(record.fingerprint).toBe(fingerprintV2);
      expect(record.previousFingerprint).toBe(fingerprintV1);
    }
  });

  it("modified record includes both config and previousConfig", () => {
    const fresh = new Map<string, FreshFile>([[path, { fingerprint: fingerprintV2, config: configV2 }]]);
    const results = computeDiff(stateWithOneFile, fresh);
    const record = results[0];

    expect(record.type).toBe("modified");
    if (record.type === "modified") {
      expect(record.config).toEqual(configV2);
      expect(record.previousConfig).toEqual(configV1);
    }
  });

  it("emits created events for all files when state is empty", () => {
    const fresh = new Map<string, FreshFile>([
      [path, { fingerprint: fingerprintV1, config: configV1 }],
      [otherPath, { fingerprint: fingerprintV2, config: configV2 }],
    ]);
    const results = computeDiff(emptyState, fresh);

    expect(results).toHaveLength(2);
    expect(results.every((r) => r.type === "created")).toBe(true);
  });

  it("emits deleted events for all files when fresh crawl is empty", () => {
    const state: StateFileFull = {
      schemaVersion: 1,
      updatedAt: timestamp,
      files: {
        [path]: { fingerprint: fingerprintV1, lastSeenAt: timestamp, config: configV1 },
        [otherPath]: { fingerprint: fingerprintV2, lastSeenAt: timestamp, config: configV2 },
      },
    };
    const results = computeDiff(state, new Map());

    expect(results).toHaveLength(2);
    expect(results.every((r) => r.type === "deleted")).toBe(true);
  });

  it("all emitted diff records have source: 'startup_diff'", () => {
    const fresh = new Map<string, FreshFile>([[path, { fingerprint: fingerprintV1, config: configV1 }]]);
    const results = computeDiff(emptyState, fresh);

    expect(results.every((r) => r.source === "startup_diff")).toBe(true);
  });
});
