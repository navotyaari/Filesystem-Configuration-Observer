/**
 * Crawls a directory tree and yields DiscoveredRecord objects as each file is
 * processed. Traversal and file I/O run concurrently: paths are submitted to
 * p-limit immediately on discovery, and results are yielded as each read
 * completes — without waiting for the full tree to be walked first. A
 * producer-consumer queue (notify/inFlight/walkDone) coordinates the async
 * IIFE producer with the generator consumer.
 */
import { readdir, lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import pLimit from "p-limit";
import { computeFingerprint } from "./fingerprint.js";
import { emitError } from "./emitter.js";
import { isConfig } from "./validate.js";
import { MAX_FILE_SIZE } from "./constants.js";
import { isNodeError } from "./utils.js";
import type { DiscoveredRecord } from "./types.js";

async function* walkPaths(dir: string): AsyncGenerator<string> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* walkPaths(fullPath);
    } else if (entry.name.endsWith(".config.json")) {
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
  let parsed: unknown;
  try {
    parsed = JSON.parse(content.toString());
  } catch {
    emitError({
      type: "error",
      path: filePath,
      timestamp: new Date().toISOString(),
      reason: "invalid_json",
    });
    return null;
  }
  if (!isConfig(parsed)) {
    emitError({
      type: "error",
      path: filePath,
      timestamp: new Date().toISOString(),
      reason: "invalid_json",
    });
    return null;
  }
  const config = parsed;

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
  const buffer: Array<DiscoveredRecord> = [];
  let notify: (() => void) | null = null;
  let inFlight = 0;
  let walkDone = false;

  (async () => {
    for await (const filePath of walkPaths(root)) {
      inFlight++;
      void limit(() => processFile(filePath))
        .then(result => { if (result !== null) buffer.push(result); })
        .catch((error: unknown) => {
          const reason =
            isNodeError(error) && error.code === "EACCES"
              ? "permission_denied"
              : "unknown";
          emitError({ type: "error", path: filePath, timestamp: new Date().toISOString(), reason });
        })
        .finally(() => {
          inFlight--;
          notify?.();
          notify = null;
        });
    }
  })()
    .catch((error: unknown) => {
      const reason =
        isNodeError(error) && error.code === "EACCES"
          ? "permission_denied"
          : "unknown";
      emitError({ type: "error", path: root, timestamp: new Date().toISOString(), reason });
    })
    .finally(() => {
      walkDone = true;
      notify?.();
      notify = null;
    });

  while (!walkDone || inFlight > 0 || buffer.length > 0) {
    if (buffer.length === 0)
      await new Promise<void>(resolve => { notify = resolve; });
    while (buffer.length > 0) {
      yield buffer.shift()!;
    }
  }
}
