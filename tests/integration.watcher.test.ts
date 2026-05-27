import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import * as fs from "node:fs/promises";
import * as nodePath from "node:path";
import * as os from "node:os";

const tmpDir = nodePath.join(os.tmpdir(), "fs-observer-watcher-test");
const testHomeDir = nodePath.join(os.tmpdir(), "fs-observer-watcher-home");
const cliPath = nodePath.join(process.cwd(), "src", "index.ts");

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

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const STARTUP_MS = 12000;
const DEBOUNCE_MS = 500;

interface CliHandle {
  process: ChildProcess;
  watchRecords: () => ParsedRecord[];
  invalidLines: () => string[];
}

function startCli(dir: string): CliHandle {
  const watchRecords: ParsedRecord[] = [];
  const invalidLines: string[] = [];
  let buffer = "";

  const child = spawn(process.execPath, ["--import", "tsx", cliPath, dir], {
    env: { ...process.env, HOME: testHomeDir, USERPROFILE: testHomeDir },
  });

  child.stdout?.on("data", (chunk: Buffer) => {
    buffer += chunk.toString();
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const record = JSON.parse(trimmed) as ParsedRecord;
        if (record.source === "watch") {
          watchRecords.push(record);
        }
      } catch {
        invalidLines.push(trimmed);
      }
    }
  });

  return {
    process: child,
    watchRecords: () => watchRecords,
    invalidLines: () => invalidLines,
  };
}

describe("integration: watcher", () => {
  let cli: CliHandle | null = null;

  beforeEach(async () => {
    cli = null;
    await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    await fs.rm(testHomeDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    await fs.mkdir(tmpDir, { recursive: true });
  });

  afterEach(async () => {
    cli?.process.kill();
    await wait(DEBOUNCE_MS);
    await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    await fs.rm(testHomeDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it("creating a *.config.json file emits a created record with source 'watch'", async () => {
    cli = startCli(tmpDir);
    await wait(STARTUP_MS);

    await fs.writeFile(
      nodePath.join(tmpDir, "app.config.json"),
      JSON.stringify(validConfig)
    );
    await wait(DEBOUNCE_MS);

    const created = cli.watchRecords().filter((r) => r.type === "created");
    expect(created).toHaveLength(1);
    expect(created[0].path).toContain("app.config.json");
    expect(created[0].source).toBe("watch");
  }, 30000);

  it("modifying a *.config.json file emits a modified record with both fingerprints", async () => {
    await fs.writeFile(
      nodePath.join(tmpDir, "app.config.json"),
      JSON.stringify(validConfig)
    );

    cli = startCli(tmpDir);
    await wait(STARTUP_MS);

    await fs.writeFile(
      nodePath.join(tmpDir, "app.config.json"),
      JSON.stringify(updatedConfig)
    );
    await wait(DEBOUNCE_MS);

    const modified = cli.watchRecords().filter((r) => r.type === "modified");
    expect(modified).toHaveLength(1);
    expect(typeof modified[0].fingerprint).toBe("string");
    expect(typeof modified[0].previousFingerprint).toBe("string");
    expect(modified[0].fingerprint).not.toBe(modified[0].previousFingerprint);
    expect(modified[0].previousConfig?.version).toBe("1.0.0");
    expect(modified[0].config?.version).toBe("2.0.0");
  }, 30000);

  it("deleting a *.config.json file emits a deleted record with source 'watch'", async () => {
    await fs.writeFile(
      nodePath.join(tmpDir, "app.config.json"),
      JSON.stringify(validConfig)
    );

    cli = startCli(tmpDir);
    await wait(STARTUP_MS);

    await fs.rm(nodePath.join(tmpDir, "app.config.json"));
    await wait(DEBOUNCE_MS);

    const deleted = cli.watchRecords().filter((r) => r.type === "deleted");
    expect(deleted).toHaveLength(1);
    expect(deleted[0].path).toContain("app.config.json");
    expect(deleted[0].source).toBe("watch");
  }, 30000);

  it("non *.config.json file changes produce no watch events", async () => {
    cli = startCli(tmpDir);
    await wait(STARTUP_MS);

    await fs.writeFile(nodePath.join(tmpDir, "data.json"), JSON.stringify({ other: true }));
    await fs.writeFile(nodePath.join(tmpDir, "README.md"), "# docs");
    await wait(DEBOUNCE_MS);

    expect(cli.watchRecords()).toHaveLength(0);
  }, 30000);

  it("stdout remains clean NDJSON throughout — no contamination from stderr", async () => {
    cli = startCli(tmpDir);
    await wait(STARTUP_MS);

    await fs.writeFile(
      nodePath.join(tmpDir, "app.config.json"),
      JSON.stringify(validConfig)
    );
    await wait(DEBOUNCE_MS);

    expect(cli.invalidLines()).toHaveLength(0);
  }, 30000);
});
