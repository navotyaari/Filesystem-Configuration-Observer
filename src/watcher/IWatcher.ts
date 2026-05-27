import type { OutputRecord, CrawledFile } from "../types.js";

export interface IWatcher {
  start(
    root: string,
    initialState: Map<string, CrawledFile>,
    handler: (record: OutputRecord) => void
  ): Promise<void>;
  stop(): Promise<void>;
}
