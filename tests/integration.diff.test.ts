import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs/promises";
import * as nodePath from "node:path";
import * as os from "node:os";

const cliPath = nodePath.join(process.cwd(), "src", "index.ts");

let tmpDir: string;
let testHomeDir: string;
let statePath: string;
let _testRunId = 0;

interface ParsedRecord {
  type: string;
  source: string;
  path: string;
  fingerprint?: string;
  previousFingerprint?: string;
  config?: { version: string };
  previousConfig?: { version: string };
}

const validConfig = {
  name: "test-app",
  version: "1.0.0",
  servers: [{ name: "main", command: "node", args: ["index.js"] }],
};

const updatedConfig = {
  name: "test-app",
  version: "2.0.0",
  servers: [{ name: "main", command: "node", args: ["server.js"] }],
};

function runCli(dir: string): { stdout: string; stderr: string } {
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", cliPath, dir],
    {
      encoding: "utf8",
      timeout: 10000,
      cwd: process.cwd(),
      env: { ...process.env, HOME: testHomeDir, USERPROFILE: testHomeDir },
    }
  );
  return { stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function parseNdjson(output: string): ParsedRecord[] {
  return output
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as ParsedRecord);
}

describe("integration: diff / restart", () => {
  beforeEach(async () => {
    _testRunId++;
    tmpDir = nodePath.join(os.tmpdir(), `fs-observer-diff-test-${_testRunId}`);
    testHomeDir = nodePath.join(os.tmpdir(), `fs-observer-diff-home-${_testRunId}`);
    statePath = nodePath.join(testHomeDir, ".config", "fs-observer", "state.json");
    await fs.mkdir(tmpDir, { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    await fs.rm(testHomeDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it("first run with no persisted state emits discovered records with source: 'crawl'", async () => {
    await fs.writeFile(
      nodePath.join(tmpDir, "app.config.json"),
      JSON.stringify(validConfig)
    );

    const { stdout } = runCli(tmpDir);
    const discovered = parseNdjson(stdout).filter((r) => r.type === "discovered");

    expect(discovered).toHaveLength(1);
    expect(discovered.every((r) => r.source === "crawl")).toBe(true);
  }, 30000);

  it("on restart with identical files, no diff events are emitted", async () => {
    await fs.writeFile(
      nodePath.join(tmpDir, "app.config.json"),
      JSON.stringify(validConfig)
    );

    runCli(tmpDir);

    const { stdout } = runCli(tmpDir);
    const diffRecords = parseNdjson(stdout).filter((r) => r.source === "startup_diff");

    expect(diffRecords).toHaveLength(0);
  }, 30000);

  it("on restart with a new file added, emits a created event with source: 'startup_diff'", async () => {
    await fs.writeFile(
      nodePath.join(tmpDir, "existing.config.json"),
      JSON.stringify(validConfig)
    );

    runCli(tmpDir);

    await fs.mkdir(tmpDir, { recursive: true });
    await fs.writeFile(
      nodePath.join(tmpDir, "new.config.json"),
      JSON.stringify(validConfig)
    );

    const { stdout } = runCli(tmpDir);
    const created = parseNdjson(stdout).filter(
      (r) => r.type === "created" && r.source === "startup_diff"
    );

    expect(created).toHaveLength(1);
    expect(created[0].path).toContain("new.config.json");
  }, 30000);

  it("on restart with a file deleted, emits a deleted event with source: 'startup_diff'", async () => {
    await fs.writeFile(
      nodePath.join(tmpDir, "app.config.json"),
      JSON.stringify(validConfig)
    );

    runCli(tmpDir);

    await fs.rm(nodePath.join(tmpDir, "app.config.json"));

    const { stdout } = runCli(tmpDir);
    const deleted = parseNdjson(stdout).filter(
      (r) => r.type === "deleted" && r.source === "startup_diff"
    );

    expect(deleted).toHaveLength(1);
    expect(deleted[0].path).toContain("app.config.json");
  }, 30000);

  it("on restart with a file modified, emits a modified event with both fingerprints", async () => {
    await fs.writeFile(
      nodePath.join(tmpDir, "app.config.json"),
      JSON.stringify(validConfig)
    );

    runCli(tmpDir);

    await fs.writeFile(
      nodePath.join(tmpDir, "app.config.json"),
      JSON.stringify(updatedConfig)
    );

    const { stdout } = runCli(tmpDir);
    const modified = parseNdjson(stdout).filter(
      (r) => r.type === "modified" && r.source === "startup_diff"
    );

    expect(modified).toHaveLength(1);
    expect(typeof modified[0].fingerprint).toBe("string");
    expect(typeof modified[0].previousFingerprint).toBe("string");
    expect(modified[0].fingerprint).not.toBe(modified[0].previousFingerprint);
    const record = modified[0] as {
      config: { version: string };
      previousConfig: { version: string };
    };
    expect(record.previousConfig.version).toBe("1.0.0");
    expect(record.config.version).toBe("2.0.0");
  }, 30000);

  it("corrupt state file is handled gracefully — files emit as created with source: 'startup_diff'", async () => {
    await fs.writeFile(
      nodePath.join(tmpDir, "app.config.json"),
      JSON.stringify(validConfig)
    );
    await fs.mkdir(nodePath.dirname(statePath), { recursive: true });
    await fs.writeFile(statePath, "{ not valid json }");

    const { stdout } = runCli(tmpDir);
    const created = parseNdjson(stdout).filter(
      (r) => r.type === "created" && r.source === "startup_diff"
    );

    expect(created).toHaveLength(1);
  }, 30000);
});
