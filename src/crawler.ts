import { readdir, lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import pLimit from "p-limit";
import { computeFingerprint } from "./fingerprint.js";
import { emitError } from "./emitter.js";
import type { DiscoveredRecord, Config } from "./types.js";

const MAX_FILE_SIZE = 1024 * 1024;

async function* walkPaths(dir: string): AsyncGenerator<string> {
  const names = await readdir(dir);
  for (const name of names) {
    const fullPath = join(dir, name);
    const stat = await lstat(fullPath);
    if (stat.isSymbolicLink()) {
      continue;
    }
    if (stat.isDirectory()) {
      yield* walkPaths(fullPath);
    } else if (stat.isFile() && name.endsWith(".config.json")) {
      yield fullPath;
    }
  }
}

async function processFile(filePath: string): Promise<DiscoveredRecord | null> {
  const stat = await lstat(filePath);
  if (stat.size > MAX_FILE_SIZE) {
    emitError({
      type: "error",
      path: filePath,
      timestamp: new Date().toISOString(),
      reason: "file_too_large",
    });
    return null;
  }

  const content = await readFile(filePath);
  let config: Config;
  try {
    config = JSON.parse(content.toString()) as Config;
  } catch {
    emitError({
      type: "error",
      path: filePath,
      timestamp: new Date().toISOString(),
      reason: "invalid_json",
    });
    return null;
  }

  return {
    schemaVersion: 1,
    type: "discovered",
    source: "crawl",
    path: filePath,
    timestamp: new Date().toISOString(),
    fingerprint: computeFingerprint(content),
    config,
  };
}

export async function* crawl(root: string): AsyncGenerator<DiscoveredRecord> {
  const limit = pLimit(20);
  const promises: Promise<DiscoveredRecord | null>[] = [];

  for await (const filePath of walkPaths(root)) {
    promises.push(limit(() => processFile(filePath)));
  }

  for (const result of await Promise.all(promises)) {
    if (result !== null) {
      yield result;
    }
  }
}
