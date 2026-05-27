import { watch } from "node:fs";
import type { FSWatcher, Stats } from "node:fs";
import { lstat, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { computeFingerprint } from "../fingerprint.js";
import { emitError } from "../emitter.js";
import type { IWatcher } from "./IWatcher.js";
import type { OutputRecord, Config, CreatedRecord, ModifiedRecord, DeletedRecord } from "../types.js";

const MAX_FILE_SIZE = 1024 * 1024;
const DEBOUNCE_MS = 100;

interface KnownEntry {
  fingerprint: string;
  config: Config;
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

export class RecursiveWatcher implements IWatcher {
  private watcher: FSWatcher | null = null;
  private handler: ((record: OutputRecord) => void) | null = null;
  private known = new Map<string, KnownEntry>();
  private debounceTimers = new Map<string, NodeJS.Timeout>();

  onEvent(handler: (record: OutputRecord) => void): void {
    this.handler = handler;
  }

  async start(root: string): Promise<void> {
    await this.populateKnownState(root);
    this.watcher = watch(root, { recursive: true }, (_, filename) => {
      if (filename === null) return;
      const name = filename.toString();
      if (!name.endsWith(".config.json")) return;
      this.scheduleProcess(join(root, name));
    });
  }

  async stop(): Promise<void> {
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer);
    }
    this.debounceTimers.clear();
    this.watcher?.close();
    this.watcher = null;
  }

  private scheduleProcess(filePath: string): void {
    const existing = this.debounceTimers.get(filePath);
    if (existing !== undefined) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.debounceTimers.delete(filePath);
      this.processChange(filePath).catch(() => {
        emitError({
          type: "error",
          path: filePath,
          timestamp: new Date().toISOString(),
          reason: "unknown",
        });
      });
    }, DEBOUNCE_MS);
    this.debounceTimers.set(filePath, timer);
  }

  private async processChange(filePath: string): Promise<void> {
    const timestamp = new Date().toISOString();

    let stat: Stats;
    try {
      stat = await lstat(filePath);
    } catch (error) {
      if (isNodeError(error) && error.code === "ENOENT") {
        const previous = this.known.get(filePath);
        if (previous !== undefined) {
          const record: DeletedRecord = {
            schemaVersion: 1,
            type: "deleted",
            source: "watch",
            path: filePath,
            timestamp,
          };
          this.handler?.(record);
          this.known.delete(filePath);
        }
        return;
      }
      throw error;
    }

    if (stat.size > MAX_FILE_SIZE) {
      emitError({ type: "error", path: filePath, timestamp, reason: "file_too_large" });
      return;
    }

    let content: Buffer;
    try {
      content = await readFile(filePath);
    } catch {
      emitError({ type: "error", path: filePath, timestamp, reason: "unknown" });
      return;
    }

    let config: Config;
    try {
      config = JSON.parse(content.toString()) as Config;
    } catch {
      emitError({ type: "error", path: filePath, timestamp, reason: "invalid_json" });
      return;
    }

    const fingerprint = computeFingerprint(content);
    const previous = this.known.get(filePath);
    this.known.set(filePath, { fingerprint, config });

    if (previous === undefined) {
      const record: CreatedRecord = {
        schemaVersion: 1,
        type: "created",
        source: "watch",
        path: filePath,
        timestamp,
        fingerprint,
        config,
      };
      this.handler?.(record);
    } else if (previous.fingerprint !== fingerprint) {
      const record: ModifiedRecord = {
        schemaVersion: 1,
        type: "modified",
        source: "watch",
        path: filePath,
        timestamp,
        fingerprint,
        previousFingerprint: previous.fingerprint,
        config,
        previousConfig: previous.config,
      };
      this.handler?.(record);
    }
  }

  private async populateKnownState(dir: string): Promise<void> {
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const fullPath = join(dir, name);
      let stat: Stats;
      try {
        stat = await lstat(fullPath);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        await this.populateKnownState(fullPath);
      } else if (stat.isFile() && name.endsWith(".config.json") && stat.size <= MAX_FILE_SIZE) {
        try {
          const content = await readFile(fullPath);
          const config = JSON.parse(content.toString()) as Config;
          this.known.set(fullPath, { fingerprint: computeFingerprint(content), config });
        } catch {
          continue;
        }
      }
    }
  }
}
