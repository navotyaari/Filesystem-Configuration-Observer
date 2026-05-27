import { lstat, readFile } from "node:fs/promises";
import type { Stats } from "node:fs";
import { computeFingerprint } from "../fingerprint.js";
import { emitError } from "../emitter.js";
import { isConfig } from "../validate.js";
import { MAX_FILE_SIZE } from "../constants.js";
import { isNodeError } from "../utils.js";
import type { OutputRecord, Config, CreatedRecord, ModifiedRecord, DeletedRecord } from "../types.js";

const DEBOUNCE_MS = 100;

interface KnownEntry {
  fingerprint: string;
  config: Config;
}

export abstract class BaseWatcher {
  protected handler: ((record: OutputRecord) => void) | null = null;
  protected known = new Map<string, KnownEntry>();
  protected debounceTimers = new Map<string, NodeJS.Timeout>();

  onEvent(handler: (record: OutputRecord) => void): void {
    this.handler = handler;
  }

  protected scheduleProcess(filePath: string): void {
    const existing = this.debounceTimers.get(filePath);
    if (existing !== undefined) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.debounceTimers.delete(filePath);
      this.processChange(filePath).catch((error: unknown) => {
        const reason =
          isNodeError(error) && error.code === "EACCES"
            ? "permission_denied"
            : "unknown";
        emitError({ type: "error", path: filePath, timestamp: new Date().toISOString(), reason });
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
    } catch (error) {
      const reason =
        isNodeError(error) && error.code === "EACCES"
          ? "permission_denied"
          : "unknown";
      emitError({ type: "error", path: filePath, timestamp, reason });
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(content.toString());
    } catch {
      emitError({ type: "error", path: filePath, timestamp, reason: "invalid_json" });
      return;
    }
    if (!isConfig(parsed)) {
      emitError({ type: "error", path: filePath, timestamp, reason: "invalid_json" });
      return;
    }
    const config: Config = parsed;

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

}
