import { join } from "node:path";
import { homedir } from "node:os";
import { lstat } from "node:fs/promises";
import { readState, writeState } from "./state.js";
import { crawl } from "./crawler.js";
import { computeDiff } from "./diff.js";
import { createWatcher } from "./watcher/factory.js";
import { emitRecord, emitError } from "./emitter.js";
import type { CrawledFile, StateFile } from "./types.js";

const STATE_PATH = join(homedir(), ".config", "fs-observer", "state.json");

async function main(): Promise<void> {
  const root = process.argv[2];

  if (root === undefined) {
    emitError({ type: "error", path: "", timestamp: new Date().toISOString(), reason: "unknown" });
    process.exit(1);
  }

  try {
    const rootStat = await lstat(root);
    if (!rootStat.isDirectory()) throw new Error("not a directory");
  } catch {
    emitError({ type: "error", path: root, timestamp: new Date().toISOString(), reason: "unknown" });
    process.exit(1);
  }

  const persistedState = await readState(STATE_PATH);
  const crawledMap = new Map<string, CrawledFile>();

  for await (const record of crawl(root)) {
    emitRecord(record);
    crawledMap.set(record.path, { fingerprint: record.fingerprint, config: record.config });
  }

  const diffRecords = computeDiff(persistedState, crawledMap);
  for (const record of diffRecords) {
    emitRecord(record);
  }

  const crawlTimestamp = new Date().toISOString();
  const currentState: StateFile = {
    schemaVersion: 1,
    updatedAt: crawlTimestamp,
    files: Object.fromEntries(
      [...crawledMap.entries()].map(([path, { fingerprint, config }]) => [
        path,
        { fingerprint, lastSeenAt: crawlTimestamp, config },
      ])
    ),
  };

  await writeState(STATE_PATH, currentState);

  const watcher = createWatcher();

  let pendingWrite = Promise.resolve();

  watcher.onEvent((record) => {
    emitRecord(record);
    const eventTime = new Date().toISOString();
    if (record.type === "deleted") {
      delete currentState.files[record.path];
    } else if (record.type === "created" || record.type === "modified") {
      currentState.files[record.path] = { fingerprint: record.fingerprint, lastSeenAt: eventTime, config: record.config };
    }
    currentState.updatedAt = eventTime;
    pendingWrite = pendingWrite.then(() =>
      writeState(STATE_PATH, currentState).catch(() => {
        emitError({ type: "error", path: STATE_PATH, timestamp: new Date().toISOString(), reason: "unknown" });
      })
    );
  });

  await watcher.start(root, crawledMap);

  const shutdown = async (): Promise<void> => {
    await watcher.stop();
    await pendingWrite;
    process.exit(0);
  };

  process.on("SIGINT", () => { void shutdown(); });
  process.on("SIGTERM", () => { void shutdown(); });
}

main().catch(() => {
  emitError({ type: "error", path: "", timestamp: new Date().toISOString(), reason: "unknown" });
  process.exit(1);
});
