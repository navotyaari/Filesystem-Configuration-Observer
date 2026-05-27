import type { OutputRecord, CrawledFile } from "../types.js";

export interface IWatcher {
  start(root: string, initialState: Map<string, CrawledFile>): Promise<void>;
  stop(): Promise<void>;
  onEvent(handler: (record: OutputRecord) => void): void;
}
