import type { OutputRecord } from "../types.js";

export interface IWatcher {
  start(root: string): Promise<void>;
  stop(): Promise<void>;
  onEvent(handler: (record: OutputRecord) => void): void;
}
