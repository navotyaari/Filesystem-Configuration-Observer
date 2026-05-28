# fs-observer

A CLI tool that recursively discovers, watches, and normalises `*.config.json` files scattered across a directory tree. On startup it crawls the tree and emits a structured record for every config file it finds. It then enters watch mode, emitting further records whenever files are created, modified, or deleted — including a startup diff that reconciles the current state of the tree against the last persisted snapshot. All output is NDJSON on stdout; warnings and errors go to stderr and are never mixed in.

---

## Prerequisites

- Node.js 18 or later
- npm
- **Supported platforms:** macOS, Windows, and Linux. Any other platform will exit with a fatal error on startup.

---

## Installation

```bash
git clone <repo>
cd fs-observer
npm install
```

---

## Usage

```bash
npm start <root-directory>
```

The process runs until interrupted with `Ctrl+C`. Every event is written as a single JSON object followed by a newline.

**Example output**

```
{"schemaVersion":1,"type":"discovered","source":"crawl","path":"/srv/configs/app.config.json","timestamp":"2026-05-27T18:00:01.000Z","fingerprint":"sha256:3a7bd3e2a1f4c8d0e5b9f6a2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2","config":{"name":"app","version":"1.0.0","servers":[{"name":"main","command":"node","args":["index.js"]}]}}
{"schemaVersion":1,"type":"created","source":"startup_diff","path":"/srv/configs/new.config.json","timestamp":"2026-05-27T18:00:01.012Z","fingerprint":"sha256:9f2c1b4a5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f23","config":{"name":"new-service","version":"0.1.0","servers":[]}}
{"schemaVersion":1,"type":"modified","source":"watch","path":"/srv/configs/app.config.json","timestamp":"2026-05-27T18:04:22.110Z","fingerprint":"sha256:c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2","previousFingerprint":"sha256:3a7bd3e2a1f4c8d0e5b9f6a2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2","config":{"name":"app","version":"2.0.0","servers":[{"name":"main","command":"node","args":["server.js"]}]},"previousConfig":{"name":"app","version":"1.0.0","servers":[{"name":"main","command":"node","args":["index.js"]}]}}
{"schemaVersion":1,"type":"deleted","source":"watch","path":"/srv/configs/old.config.json","timestamp":"2026-05-27T18:09:55.004Z"}
```

---

## Running Tests

```bash
npm test
```

**Windows symlink note:** The symlink test requires Administrator privileges or Developer Mode. This fails loudly by design — see DECISIONS.md for reasoning.

---

## Output Contract

**stdout** carries pure NDJSON — one JSON object per line, nothing else. Every record includes `schemaVersion`, `type`, `source`, `path`, and `timestamp`. Fingerprints use the format `"sha256:<hex>"`.

**stderr** carries warnings and errors only, also as NDJSON. The two streams are strictly separated; no warning or log line ever contaminates stdout.

This separation makes the tool composable with standard Unix tooling:

```bash
# Stream events to a file while still watching the terminal
npm start /path | tee report.ndjson

# Filter to only deleted events
npm start /path | jq 'select(.type == "deleted")'

# Inspect only the startup diff
npm start /path | jq 'select(.source == "startup_diff")'
```

---

## Architecture Overview

`index.ts` is the sole orchestrator — it sequences the startup flow and wires modules together but contains no business logic of its own.

| Module | Responsibility |
|---|---|
| `crawler.ts` | Traverses the directory tree as an `AsyncGenerator`, yielding one `DiscoveredRecord` per valid config file. Traversal and file processing run concurrently. Each path is submitted to p-limit immediately on discovery; results are yielded as each individual file read completes. Up to 20 reads are in flight at all times. |
| `fingerprint.ts` | Computes a SHA-256 digest of raw file bytes and returns it as `"sha256:<hex>"`. |
| `emitter.ts` | Serialises output records to stdout and error records to stderr as NDJSON. All output in the codebase routes through this module — `console.log` is never called elsewhere. |
| `state.ts` | Reads and writes the persisted state file at `~/.config/fs-observer/state.json`. Returns an empty state on first run or on corruption. |
| `diff.ts` | Compares the persisted state map against the freshly crawled map and produces `created`, `modified`, and `deleted` records with `source: "startup_diff"`. |
| `validate.ts` | Runtime type guard (`isConfig`) that validates parsed JSON conforms to the `Config` shape before it is accepted. Rejects files with missing fields or malformed server entries. |
| `constants.ts` | Shared constants — currently `MAX_FILE_SIZE` (1 MB). |
| `utils.ts` | Shared utilities — currently `isNodeError`, a type guard for `NodeJS.ErrnoException`. |
| `types.ts` | All shared TypeScript interfaces — no logic. |
| `watcher/IWatcher.ts` | Interface contract (`start`, `stop`) that all watcher implementations must satisfy — the event handler is passed as a parameter to `start`, eliminating the need for a separate registration step. |
| `watcher/BaseWatcher.ts` | Abstract base class shared by both watcher implementations. Contains the debounce logic, `processChange`, and the `known` file map. Concrete watchers extend it and implement only the OS-specific `start` and `stop`. |
| `watcher/factory.ts` | Selects the correct watcher implementation based on `process.platform`. |
| `watcher/RecursiveWatcher.ts` | macOS and Windows implementation. Uses a single `fs.watch` handle with `{ recursive: true }` and a per-file 100 ms debounce. |
| `watcher/LinuxWatcher.ts` | Linux implementation. Registers one `fs.watch` handle per directory because the Linux kernel does not support recursive directory watching natively. Newly created subdirectories are registered immediately as they appear. |

---

## Assumptions

- The root directory passed on the command line must exist when the process starts; a missing or non-directory path is a fatal error.
- Only files matching the glob `*.config.json` are tracked; all other files and extensions are ignored.
- Files larger than 1 MB are skipped and a warning is emitted to stderr; they are not tracked in state.
- Files that contain invalid JSON are skipped and a warning is emitted to stderr; they are not tracked in state.
- Symbolic links are never followed during either crawl or watch phases; only real files and real directories are visited.
- State is persisted between runs. On restart, the tool performs a startup diff between the persisted snapshot and the current crawl, emitting `created`, `modified`, or `deleted` records for every discrepancy before entering watch mode.
- A missing or corrupt state file is treated as empty state; all discovered files are emitted as `created` events with `source: "startup_diff"`.
- The state file lives at `~/.config/fs-observer/state.json` and is never placed inside the watched directory tree, which would cause the watcher to trigger on its own writes.
- The tool watches a single root directory at a time.
- Watcher events are debounced per file path with a 100 ms window to coalesce the multiple raw events that editors emit on a single logical save.

---

## Future Features

- Multiple root directories
- Exclude patterns (glob-based filtering)
- State file schema migration
- Parallel directory traversal for very large trees
- Iterative stack-based traversal for adversarial directory trees
