/** All shared TypeScript interfaces — no logic here. */

export interface ServerConfig {
  name: string;
  command: string;
  args: string[];
}

export interface Config {
  name: string;
  version: string;
  servers: ServerConfig[];
}

export interface BaseRecord {
  schemaVersion: 1;
  type: string;
  source: "crawl" | "startup_diff" | "watch";
  path: string;
  timestamp: string;
}

export interface DiscoveredRecord extends BaseRecord {
  type: "discovered";
  fingerprint: string;
  config: Config;
}

export interface CreatedRecord extends BaseRecord {
  type: "created";
  fingerprint: string;
  config: Config;
}

export interface ModifiedRecord extends BaseRecord {
  type: "modified";
  fingerprint: string;
  previousFingerprint: string;
  config: Config;
  previousConfig: Config;
}

export interface DeletedRecord extends BaseRecord {
  type: "deleted";
}

export interface ErrorRecord {
  type: "error";
  path: string;
  timestamp: string;
  reason: "file_too_large" | "invalid_json" | "permission_denied" | "unknown";
}

export type OutputRecord =
  | DiscoveredRecord
  | CreatedRecord
  | ModifiedRecord
  | DeletedRecord;

export interface StateEntry {
  fingerprint: string;
  lastSeenAt: string;
  config: Config;
}

export interface StateFile {
  schemaVersion: 1;
  updatedAt: string;
  files: Record<string, StateEntry>;
}

export type CrawledFile = { fingerprint: string; config: Config };
