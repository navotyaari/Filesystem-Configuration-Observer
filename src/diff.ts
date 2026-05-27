import type { Config, OutputRecord, CreatedRecord, ModifiedRecord, DeletedRecord } from "./types.js";

interface PersistedEntry {
  fingerprint: string;
  lastSeenAt: string;
  config?: Config;
}

interface PersistedState {
  schemaVersion: 1;
  updatedAt: string;
  files: Record<string, PersistedEntry>;
}

type CrawledFile = { fingerprint: string; config: Config };

export function computeDiff(
  persisted: PersistedState,
  crawled: Map<string, CrawledFile>
): OutputRecord[] {
  const timestamp = new Date().toISOString();
  const results: OutputRecord[] = [];

  for (const [path, { fingerprint, config }] of crawled) {
    const entry = persisted.files[path];
    if (entry === undefined) {
      const record: CreatedRecord = {
        schemaVersion: 1,
        type: "created",
        source: "startup_diff",
        path,
        timestamp,
        fingerprint,
        config,
      };
      results.push(record);
    } else if (entry.fingerprint !== fingerprint) {
      const record: ModifiedRecord = {
        schemaVersion: 1,
        type: "modified",
        source: "startup_diff",
        path,
        timestamp,
        fingerprint,
        previousFingerprint: entry.fingerprint,
        config,
        previousConfig: entry.config ?? config,
      };
      results.push(record);
    }
  }

  for (const path of Object.keys(persisted.files)) {
    if (!crawled.has(path)) {
      const record: DeletedRecord = {
        schemaVersion: 1,
        type: "deleted",
        source: "startup_diff",
        path,
        timestamp,
      };
      results.push(record);
    }
  }

  return results;
}
