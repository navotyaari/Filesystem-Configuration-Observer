import type { IWatcher } from "./IWatcher.js";
import { RecursiveWatcher } from "./RecursiveWatcher.js";
import { LinuxWatcher } from "./LinuxWatcher.js";

export function createWatcher(): IWatcher {
  if (process.platform === "darwin" || process.platform === "win32") {
    return new RecursiveWatcher();
  }
  if (process.platform === "linux") {
    return new LinuxWatcher();
  }
  throw new Error(`Unsupported platform: ${process.platform}`);
}
