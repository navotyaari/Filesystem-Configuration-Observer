import type { OutputRecord, ErrorRecord } from "./types.js";

export function emitRecord(record: OutputRecord): void {
  process.stdout.write(JSON.stringify(record) + "\n");
}

export function emitError(record: ErrorRecord): void {
  process.stderr.write(JSON.stringify(record) + "\n");
}
