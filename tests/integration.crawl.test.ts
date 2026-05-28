import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs/promises";
import * as nodePath from "node:path";
import * as os from "node:os";

const tmpDir = nodePath.join(os.tmpdir(), "fs-observer-integration-test");
const testHomeDir = nodePath.join(os.tmpdir(), "fs-observer-crawl-home");
const cliPath = nodePath.join(process.cwd(), "src", "index.ts");

interface ParsedRecord {
  type: string;
  source: string;
  schemaVersion: number;
  path: string;
  timestamp: string;
  fingerprint?: string;
  config?: unknown;
}

const validConfig = {
  name: "test-app",
  version: "1.0.0",
  servers: [{ name: "main", command: "node", args: ["index.js"] }],
};

function runCli(dir: string): { stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, ["--import", "tsx", cliPath, dir], {
    encoding: "utf8",
    timeout: 10000,
    cwd: process.cwd(),
    env: { ...process.env, HOME: testHomeDir, USERPROFILE: testHomeDir },
  });
  return { stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function parseNdjson(output: string): ParsedRecord[] {
  return output
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as ParsedRecord);
}

describe("integration: crawl", () => {
  beforeEach(async () => {
    await fs.rm(testHomeDir, { recursive: true, force: true });
    await fs.rm(tmpDir, { recursive: true, force: true });
    await fs.mkdir(tmpDir, { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
    await fs.rm(testHomeDir, { recursive: true, force: true });
  });

  it("emits exactly one discovered record for a single valid config file", async () => {
    await fs.writeFile(
      nodePath.join(tmpDir, "app.config.json"),
      JSON.stringify(validConfig)
    );

    const { stdout } = runCli(tmpDir);
    const records = parseNdjson(stdout);

    expect(records.filter((r) => r.type === "discovered")).toHaveLength(1);
  });

  it("discovered record contains all required fields", async () => {
    await fs.writeFile(
      nodePath.join(tmpDir, "app.config.json"),
      JSON.stringify(validConfig)
    );

    const { stdout } = runCli(tmpDir);
    const record = parseNdjson(stdout).find((r) => r.type === "discovered");

    expect(record).toBeDefined();
    expect(record?.schemaVersion).toBe(1);
    expect(record?.type).toBe("discovered");
    expect(record?.source).toBe("crawl");
    expect(typeof record?.path).toBe("string");
    expect(typeof record?.timestamp).toBe("string");
    expect(typeof record?.fingerprint).toBe("string");
    expect(record?.config).toBeDefined();
  });

  it("source is 'crawl' for all discovered-type records", async () => {
    await fs.writeFile(
      nodePath.join(tmpDir, "app.config.json"),
      JSON.stringify(validConfig)
    );

    const { stdout } = runCli(tmpDir);
    const discovered = parseNdjson(stdout).filter((r) => r.type === "discovered");

    expect(discovered.length).toBeGreaterThan(0);
    expect(discovered.every((r) => r.source === "crawl")).toBe(true);
  });

  it("invalid JSON files produce a warning on stderr and no discovered record on stdout", async () => {
    await fs.writeFile(
      nodePath.join(tmpDir, "broken.config.json"),
      "{ not valid json }"
    );

    const { stdout, stderr } = runCli(tmpDir);
    const discovered = parseNdjson(stdout).filter((r) => r.type === "discovered");

    expect(discovered).toHaveLength(0);
    expect(stderr.trim().length).toBeGreaterThan(0);
  });

  it("non *.config.json files produce no output on stdout", async () => {
    await fs.writeFile(
      nodePath.join(tmpDir, "data.json"),
      JSON.stringify({ other: true })
    );
    await fs.writeFile(nodePath.join(tmpDir, "README.md"), "# docs");

    const { stdout } = runCli(tmpDir);

    expect(stdout.trim()).toBe("");
  });

  it("stdout contains only valid NDJSON — every line is parseable as JSON", async () => {
    await fs.writeFile(
      nodePath.join(tmpDir, "app.config.json"),
      JSON.stringify(validConfig)
    );

    const { stdout } = runCli(tmpDir);
    const lines = stdout.split("\n").filter((line) => line.trim().length > 0);

    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(() => JSON.parse(line)).not.toThrow();
    }
  });

  it("stderr is empty when all files are valid", async () => {
    await fs.writeFile(
      nodePath.join(tmpDir, "app.config.json"),
      JSON.stringify(validConfig)
    );

    const { stderr } = runCli(tmpDir);

    expect(stderr.trim()).toBe("");
  });
});
