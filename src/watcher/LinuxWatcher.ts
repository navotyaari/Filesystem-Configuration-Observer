import { watch } from "node:fs";
import type { FSWatcher, Stats } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { IWatcher } from "./IWatcher.js";
import type { CrawledFile, OutputRecord } from "../types.js";
import { isNodeError } from "../utils.js";
import { emitError } from "../emitter.js";
import { BaseWatcher } from "./BaseWatcher.js";

export class LinuxWatcher extends BaseWatcher implements IWatcher {
  private watchers = new Map<string, FSWatcher>();

  async start(root: string, initialState: Map<string, CrawledFile>, handler: (record: OutputRecord) => void): Promise<void> {
    this.handler = handler;
    for (const [path, entry] of initialState) {
      this.known.set(path, entry);
    }
    await this.watchRecursively(root);
  }

  async stop(): Promise<void> {
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer);
    }
    this.debounceTimers.clear();
    for (const watcher of this.watchers.values()) {
      watcher.close();
    }
    this.watchers.clear();
  }

  private watchDirectory(dir: string): void {
    if (this.watchers.has(dir)) return;
    const watcher = watch(dir, (_, filename) => {
      if (filename === null) return;
      const fullPath = join(dir, filename.toString());
      this.handleEvent(fullPath).catch(() => {
        emitError({ type: "error", path: dir, timestamp: new Date().toISOString(), reason: "unknown" });
      });
    });
    watcher.on("error", () => {
      emitError({
        type: "error",
        path: dir,
        timestamp: new Date().toISOString(),
        reason: "unknown",
      });
      watcher.close();
      this.watchers.delete(dir);
    });
    this.watchers.set(dir, watcher);
  }

  private async watchRecursively(dir: string): Promise<void> {
    this.watchDirectory(dir);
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
      if (!stat.isSymbolicLink() && stat.isDirectory()) {
        await this.watchRecursively(fullPath);
      }
    }
  }

  private async registerAndScan(dir: string): Promise<void> {
    this.watchDirectory(dir);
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
        await this.registerAndScan(fullPath);
      } else if (stat.isFile() && name.endsWith(".config.json")) {
        this.scheduleProcess(fullPath);
      }
    }
  }

  private async handleEvent(fullPath: string): Promise<void> {
    let stat: Stats;
    try {
      stat = await lstat(fullPath);
    } catch (error) {
      if (!isNodeError(error) || error.code !== "ENOENT") return;
      const dirWatcher = this.watchers.get(fullPath);
      if (dirWatcher !== undefined) {
        dirWatcher.close();
        this.watchers.delete(fullPath);
      }
      if (fullPath.endsWith(".config.json")) {
        this.scheduleProcess(fullPath);
      }
      return;
    }

    if (stat.isDirectory()) {
      if (!this.watchers.has(fullPath)) {
        await this.registerAndScan(fullPath);
      }
    } else if (stat.isFile() && fullPath.endsWith(".config.json")) {
      this.scheduleProcess(fullPath);
    }
  }
}
