import type { OutputRecord } from "../types.js";
import type { IWatcher } from "./IWatcher.js";

export class RecursiveWatcher implements IWatcher {
  async start(_root: string): Promise<void> {}
  async stop(): Promise<void> {}
  onEvent(_handler: (record: OutputRecord) => void): void {}
}
