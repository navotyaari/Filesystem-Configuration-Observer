import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { emitError } from "./emitter.js";
import { isNodeError } from "./utils.js";
import type { StateFile, CreatedRecord, ModifiedRecord, DeletedRecord } from "./types.js";

export const STATE_PATH = join(homedir(), ".config", "fs-observer", "state.json");

function buildEmptyState(): StateFile {
  return { schemaVersion: 1, updatedAt: new Date().toISOString(), files: {} };
}

export async function readState(statePath: string = STATE_PATH): Promise<StateFile> {
  let raw: string;
  try {
    raw = await readFile(statePath, "utf-8");
  } catch (error) {
    if (isNodeError(error) && error.code === "ENOENT") return buildEmptyState();
    emitError({
      type: "error",
      path: statePath,
      timestamp: new Date().toISOString(),
      reason: isNodeError(error) && error.code === "EACCES" ? "permission_denied" : "unknown",
    });
    return buildEmptyState();
  }

  try {
    return JSON.parse(raw) as StateFile;
  } catch {
    emitError({
      type: "error",
      path: statePath,
      timestamp: new Date().toISOString(),
      reason: "invalid_json",
    });
    return buildEmptyState();
  }
}

export function applyEvent(state: StateFile, record: CreatedRecord | ModifiedRecord | DeletedRecord, eventTime: string): StateFile {
  const files = { ...state.files };
  if (record.type === "deleted") {
    delete files[record.path];
  } else if (record.type === "created" || record.type === "modified") {
    files[record.path] = { fingerprint: record.fingerprint, lastSeenAt: eventTime, config: record.config };
  }
  return { ...state, files, updatedAt: eventTime };
}

export async function writeState(statePath: string = STATE_PATH, state: StateFile): Promise<void> {
  const dir = dirname(statePath);
  await mkdir(dir, { recursive: true });
  const tmpPath = statePath + ".tmp";
  await writeFile(tmpPath, JSON.stringify(state));
  await rename(tmpPath, statePath);
}
