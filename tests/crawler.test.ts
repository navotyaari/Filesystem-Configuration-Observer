import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { crawl } from "../src/crawler.js";
import * as fs from "node:fs/promises";
import * as nodePath from "node:path";
import * as os from "node:os";

const tmpDir = nodePath.join(os.tmpdir(), "fs-observer-test");

const validConfig = {
  name: "test-app",
  version: "1.0.0",
  servers: [{ name: "main", command: "node", args: ["index.js"] }],
};

async function collect<T>(gen: AsyncGenerator<T>): Promise<T[]> {
  const results: T[] = [];
  for await (const item of gen) {
    results.push(item);
  }
  return results;
}

describe("crawl", () => {
  beforeEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
    await fs.mkdir(tmpDir, { recursive: true });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("discovers a single *.config.json file in the root directory", async () => {
    await fs.writeFile(
      nodePath.join(tmpDir, "app.config.json"),
      JSON.stringify(validConfig)
    );

    const results = await collect(crawl(tmpDir));

    expect(results).toHaveLength(1);
    expect(results[0].path).toBe(nodePath.join(tmpDir, "app.config.json"));
  });

  it("discovers *.config.json files in nested subdirectories", async () => {
    await fs.mkdir(nodePath.join(tmpDir, "a", "b"), { recursive: true });
    await fs.writeFile(
      nodePath.join(tmpDir, "root.config.json"),
      JSON.stringify(validConfig)
    );
    await fs.writeFile(
      nodePath.join(tmpDir, "a", "nested.config.json"),
      JSON.stringify(validConfig)
    );
    await fs.writeFile(
      nodePath.join(tmpDir, "a", "b", "deep.config.json"),
      JSON.stringify(validConfig)
    );

    const results = await collect(crawl(tmpDir));

    expect(results).toHaveLength(3);
  });

  it("ignores files that do not match *.config.json", async () => {
    await fs.writeFile(nodePath.join(tmpDir, "app.config.json"), JSON.stringify(validConfig));
    await fs.writeFile(nodePath.join(tmpDir, "README.md"), "not a config");
    await fs.writeFile(nodePath.join(tmpDir, "data.json"), JSON.stringify({ other: true }));
    await fs.writeFile(nodePath.join(tmpDir, "config.yaml"), "name: app");

    const results = await collect(crawl(tmpDir));

    expect(results).toHaveLength(1);
  });

  it("skips files larger than 1MB and emits a warning to stderr", async () => {
    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const largeContent = Buffer.alloc(1024 * 1024 + 1, "x");
    await fs.writeFile(nodePath.join(tmpDir, "large.config.json"), largeContent);

    const results = await collect(crawl(tmpDir));

    expect(results).toHaveLength(0);
    expect(stderrSpy).toHaveBeenCalled();
  });

  it("skips files with invalid JSON and emits a warning to stderr", async () => {
    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await fs.writeFile(nodePath.join(tmpDir, "broken.config.json"), "{ not valid json }");

    const results = await collect(crawl(tmpDir));

    expect(results).toHaveLength(0);
    expect(stderrSpy).toHaveBeenCalled();
  });

  it("skips files with valid JSON but wrong schema and emits a warning to stderr", async () => {
    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await fs.writeFile(nodePath.join(tmpDir, "wrong.config.json"), JSON.stringify({ foo: "bar" }));

    const results = await collect(crawl(tmpDir));

    expect(results).toHaveLength(0);
    expect(stderrSpy).toHaveBeenCalled();
  });

  it("skips files where servers contains invalid items and emits a warning", async () => {
    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await fs.writeFile(
      nodePath.join(tmpDir, "badservers.config.json"),
      JSON.stringify({ name: "x", version: "1", servers: [null] })
    );

    const results = await collect(crawl(tmpDir));

    expect(results).toHaveLength(0);
    expect(stderrSpy).toHaveBeenCalled();
  });

  it("does not follow symlinks", async () => {
    const targetDir = nodePath.join(tmpDir, "real");
    await fs.mkdir(targetDir);
    await fs.writeFile(
      nodePath.join(targetDir, "linked.config.json"),
      JSON.stringify(validConfig)
    );
    try {
      await fs.symlink(targetDir, nodePath.join(tmpDir, "link"));
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === "EPERM") {
        throw new Error(
          "Symlink test requires elevated privileges on Windows. " +
          "Run your terminal as Administrator or enable Developer Mode " +
          "in Windows Settings → For Developers → Developer Mode."
        );
      }
      throw err;
    }

    const results = await collect(crawl(tmpDir));

    const paths = results.map((r) => r.path);
    const linkDir = nodePath.join(tmpDir, "link") + nodePath.sep;
    expect(paths.some((p) => p.startsWith(linkDir))).toBe(false);
  });

  it("produces no results for an empty directory", async () => {
    const results = await collect(crawl(tmpDir));

    expect(results).toHaveLength(0);
  });

  it("discovered records have source: 'crawl' and type: 'discovered'", async () => {
    await fs.writeFile(
      nodePath.join(tmpDir, "app.config.json"),
      JSON.stringify(validConfig)
    );

    const results = await collect(crawl(tmpDir));

    expect(results[0].source).toBe("crawl");
    expect(results[0].type).toBe("discovered");
  });

  it("each discovered record contains a valid fingerprint, path, and parsed config", async () => {
    await fs.writeFile(
      nodePath.join(tmpDir, "app.config.json"),
      JSON.stringify(validConfig)
    );

    const results = await collect(crawl(tmpDir));
    const record = results[0];

    expect(record.path).toBe(nodePath.join(tmpDir, "app.config.json"));
    expect(record.fingerprint).toMatch(/^sha256:[a-f0-9]+$/);
    expect(record.config).toMatchObject(validConfig);
  });
});
