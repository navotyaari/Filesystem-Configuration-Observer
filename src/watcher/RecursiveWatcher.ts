import { watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import { join } from "node:path";
import type { IWatcher } from "./IWatcher.js";
import type { CrawledFile, OutputRecord } from "../types.js";
import { BaseWatcher } from "./BaseWatcher.js";

export class RecursiveWatcher extends BaseWatcher implements IWatcher {
  private watcher: FSWatcher | null = null;

  async start(root: string, initialState: Map<string, CrawledFile>, handler: (record: OutputRecord) => void): Promise<void> {
    this.handler = handler;
    for (const [path, entry] of initialState) {
      this.known.set(path, entry);
    }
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
}
