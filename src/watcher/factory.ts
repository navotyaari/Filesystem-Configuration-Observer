import type { IWatcher } from "./IWatcher.js";
import { RecursiveWatcher } from "./RecursiveWatcher.js";
import { LinuxWatcher } from "./LinuxWatcher.js";
import { emitError } from "../emitter.js";

export function createWatcher(): IWatcher {
  if (process.platform === "darwin" || process.platform === "win32") {
    return new RecursiveWatcher();
  }
  if (process.platform === "linux") {
    return new LinuxWatcher();
  }
  emitError({ type: "error", path: "", timestamp: new Date().toISOString(), reason: "unknown" });
  process.exit(1);
}
