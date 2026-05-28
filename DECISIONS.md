# DECISIONS.md

This document captures the architectural decisions, tradeoffs, and assumptions made during the development of fs-observer. It is intended to give future maintainers (and reviewers) a clear picture of why the system is shaped the way it is, not just what it does.

---

## Language Choice

TypeScript was chosen for its strict type system, which catches interface mismatches between modules at compile time rather than at runtime. Node.js is the natural fit for a filesystem observer: it ships with `fs.watch`, `node:crypto`, and `node:path` as built-ins, eliminating the need for any platform-specific native addons. The `tsx` dev runner and `tsc` compiler give excellent tooling without a heavy build pipeline.

---

## Architecture: Thin Orchestrator

`index.ts` is a thin orchestrator — it sequences module calls but contains no business logic. Each module has a single, clearly named responsibility: `crawler.ts` traverses, `fingerprint.ts` hashes, `diff.ts` compares, `state.ts` persists, `emitter.ts` outputs, and the `watcher/` family watches. This separation makes every module independently testable with simple unit tests, and makes `index.ts` readable at a glance as a high-level flow description. If business logic were allowed to accumulate in `index.ts` it would become a god module impossible to test in isolation.

---

## Crawl Strategy: AsyncGenerator Producer + p-limit Consumer

**Why AsyncGenerator:** Traversal and file processing run concurrently. Each file path is submitted to p-limit the moment it is discovered by `walkPaths`; each result is yielded the moment that individual file read completes — without waiting for traversal to finish or for any other file. A shared buffer and a single `notify` callback coordinate the background traversal loop with the generator's consumer loop. Up to 20 file reads remain in flight at all times across both phases.

**Why p-limit with concurrency 20:** Reading a file involves waiting for the OS to return bytes from disk or cache. That wait is I/O latency, not CPU work. Running up to 20 file reads in parallel keeps the disk pipeline full without overwhelming the OS file-descriptor limit. The concurrency cap of 20 is a conservative default that works well across macOS, Windows, and Linux without tuning.

**Why sequential directory traversal:** `readdir` calls return quickly because the kernel buffers directory entries. Parallelizing directory traversal would require coordinating concurrent AsyncGenerators, adding complexity and non-deterministic ordering, for no meaningful throughput benefit at the assumed scale of this tool (config files across a developer workstation or service deployment, not millions of files).

---

## Watcher: Interface + OS Factory

**Why IWatcher interface:** The rest of the application — `index.ts`, tests, and future integrations — should not know which OS it is running on. The `IWatcher` interface enforces this boundary. `factory.ts` selects the correct implementation based on `process.platform` and is the only place in the codebase where the OS is inspected.

**Why the handler is passed to `start` rather than registered via `onEvent`:** An earlier design had a separate `onEvent(handler)` method that had to be called before `start`. Nothing in the type system enforced this ordering — if `start` fired an event before `onEvent` was called, the handler would be null and the event silently dropped. Passing the handler directly to `start` makes the correct ordering structurally impossible to violate: the handler is required at the point the watcher begins watching, with no separate registration step.

**RecursiveWatcher (macOS and Windows):** Uses `fs.watch(root, { recursive: true })`, which delegates to FSEvents on macOS and `ReadDirectoryChangesW` on Windows. A single watcher handle covers the entire tree.

**LinuxWatcher:** The Linux `inotify` subsystem does not support recursive watching natively. `LinuxWatcher` registers one `fs.watch` handle per directory. When a new subdirectory is created, it immediately registers a watcher for that directory and scans for any files already inside it, so no event is missed.

**Why 100ms debounce:** Editors commonly emit multiple raw OS events per logical save (create temp file, rename, sync, close). Without debouncing, a single user save could produce a burst of `created`, `modified`, and `deleted` events for the same path. A 100ms debounce window collapses these into a single event, which is what downstream consumers expect.

**Unsupported platforms:** The factory emits a structured error to stderr and exits with code 1 for any platform other than `darwin`, `win32`, and `linux`. BSDs and other POSIX systems are not currently supported.

---

## State File Location

The state file lives at `~/.config/fs-observer/state.json` rather than inside the watched directory tree for three reasons:

1. **Avoids self-triggering.** If the state file were inside the watched tree, every write would trigger a watcher event for the state file itself, creating an infinite loop.
2. **Survives directory deletion.** If the watched directory is deleted and recreated, the state from the previous run is still available for a meaningful startup diff.
3. **Reliably writable.** The watched directory may be read-only (a mounted network share, a container volume). The user's home config directory is always writable by the process owner.

---

## State File: Atomic Writes

The state file is written atomically: the new content is first written to a sibling `.tmp` file, then `rename` replaces the real file in a single filesystem operation. `rename` is atomic on Linux, macOS, and Windows (same volume), so the state file is always either the previous complete version or the new complete version — never a partial write. A non-atomic `writeFile` directly to the state path would truncate the file before writing; a process kill between those two operations would leave the file empty or corrupt, causing the next startup to lose its entire diff history.

---

## Fingerprint Algorithm

SHA-256 was chosen because it is available in `node:crypto` with no external dependency, is collision-resistant for all practical purposes, and is universally understood. The algorithm name is included as a prefix in every fingerprint value (`"sha256:<hex>"`) so that downstream consumers can parse it without assuming the algorithm. If a future version of the tool switches to a faster algorithm (e.g., BLAKE3), existing saved reports and state files remain interpretable without ambiguity.

---

## Config Validation

Config files are validated at runtime with a type guard (`isConfig`) rather than accepted via an unchecked cast (`JSON.parse(...) as Config`). The guard checks that the top-level object has `name`, `version`, and `servers` fields of the correct types, and recursively checks that every item in `servers` has `name`, `command`, and `args` fields — including that `args` contains only strings. A file that passes `JSON.parse` but fails `isConfig` is treated the same as invalid JSON: a warning is emitted to stderr and the file is skipped. This prevents malformed files from silently producing records with undefined fields at runtime.

---

## Output Contract

**Why strict stdout/stderr separation:** `stdout` must be safe to pipe directly into another process — a log aggregator, `jq`, or a file. A single warning line on `stdout` would silently corrupt the NDJSON stream and cause the downstream consumer to fail at an unpredictable point. Routing all warnings and errors to `stderr` means the pipe is always clean.

**Why NDJSON:** One JSON object per line is the simplest format that is both machine-parseable and trivially filterable with standard Unix tools. A single record can be read with `JSON.parse(line)` without a streaming JSON parser. `jq`, `grep`, and `awk` all work naturally with line-delimited input.

---

## Schema Design

**Why `source` field:** A downstream consumer receiving events on `stdout` needs to know whether a record came from the initial crawl (`"crawl"`), the startup reconciliation (`"startup_diff"`), or a live filesystem change (`"watch"`). Without `source`, the consumer would have to infer context from timing, which is fragile.

**Why `previousFingerprint` and `previousConfig` on `modified` records:** Each record is designed to be self-contained. A consumer saving a report to disk should be able to answer "what changed and what was there before?" from the record alone, without cross-referencing an earlier `discovered` record. This is especially important for asynchronous consumers that may process events out of order.

**Why `schemaVersion` on every record:** Embedding the schema version in every record (rather than in a header record) means each record can be consumed independently. A consumer that skips unknown `schemaVersion` values will continue to function correctly when a new schema is introduced, rather than failing because it missed a header.

---

## Crawl Records and Startup Diff: Double Emission on First Run

On first run with no state file, every discovered file appears twice on `stdout`: once as `type: "discovered"` with `source: "crawl"` (the crawler found it on disk), and once as `type: "created"` with `source: "startup_diff"` (the diff against empty state treats every file as new). This is expected behaviour, not a bug.

The two records carry different semantic meaning. A `discovered` record means "this file exists right now on disk." A `created` record means "this file appeared since the last known state." A downstream consumer should use the `source` field to distinguish context: `"crawl"` records describe current reality; `"startup_diff"` records describe deltas relative to the previous run.

On subsequent runs, an unchanged file produces only a `discovered` record with no corresponding diff event, because the persisted state already reflects its fingerprint.

The alternative design — suppressing the `startup_diff` output on first run — was rejected because it would require the diff logic to distinguish between two very different conditions that both present as empty state: a genuine first run, and a run where all previously known files have been deleted. Conflating these two conditions in the diff layer would either suppress real deletion events or require coupling the diff module to state-file metadata it has no business knowing about. Emitting both records in all cases keeps the diff logic simple and unconditional.

---

## Change Detection: Custom State vs Git

We considered leveraging Git for change detection (comparing the current working tree against a baseline commit) instead of maintaining a bespoke state file. We rejected this approach for three reasons: (1) the watched directory is not required to be a Git repository — it may be any path on the filesystem; (2) querying Git's object database reliably from an external process requires spawning `git` as a subprocess, introducing a dependency on `git` being installed and on the shell environment; (3) a custom state file can be written atomically with exactly the fields the tool needs, whereas Git's representation is designed for human-readable version history, not machine-queryable snapshots of arbitrary content fingerprints. The custom state file approach is simpler, dependency-free, and purpose-built for the problem.

---

## Known Tradeoffs

### Directory Traversal: Recursive vs Iterative

The current implementation uses recursive async generator calls (`walkPaths` calls itself for each subdirectory). This is straightforward to read and reason about. The tradeoff is that a pathologically deep directory tree can exhaust the JavaScript call stack. In practice, real-world filesystem trees rarely exceed a few dozen levels of nesting, and Node.js's default stack depth handles hundreds of recursive frames comfortably. For adversarial inputs (a crafted directory tree thousands of levels deep), an iterative approach using an explicit stack array would be strictly safer. This is tracked as a future improvement.

### File Processing: Sequential Traversal + Parallel I/O

Directory traversal is sequential (one `readdir` at a time) while file reads are parallelized up to 20 concurrent operations. This asymmetry was a deliberate choice: `readdir` calls are fast because the kernel caches directory entries, while individual file reads may block on disk. Parallelizing `readdir` would require coordinating multiple concurrent generators, adding ordering complexity without meaningful throughput gain at the assumed scale of this tool.

### State File: Full Rewrite on Each Change

The state file is rewritten in its entirety on every change event rather than patched in place. This is simpler and avoids the risk of corruption from partial writes or concurrent access. The tradeoff is that a very large state file (tens of thousands of config files) would incur proportional I/O overhead on every single file event. For the assumed deployment scale — tens to hundreds of config files — this overhead is negligible.

---

## Symlink Test Behavior on Windows

On Windows, creating symlinks requires either Administrator privileges or Developer Mode enabled in Windows Settings → For Developers → Developer Mode. The symlink test in `tests/crawler.test.ts` does not skip itself on Windows — it fails loudly with a descriptive error message explaining exactly what the developer needs to do to enable symlink creation. This is intentional: silently skipping the test would hide the fact that symlink-following behaviour is not being verified on the developer's machine, giving false confidence that the crawler is correct. A test that fails with a clear, actionable message is more useful than a test that is silently absent.

Additionally, Windows directory symlinks created by Node.js `fs.symlink` are represented as NTFS reparse points. The `lstat()` API does not reliably classify these as symlinks — it may report `isDirectory: true` and `isSymbolicLink: false` for a directory junction. The crawler uses `readdir({ withFileTypes: true })` instead, which correctly identifies reparse points as symbolic links via the `FILE_ATTRIBUTE_REPARSE_POINT` flag returned by `FindNextFile`.

---

## What I Would Do Differently With More Time

- Add integration test coverage for the watcher on Linux specifically, since `LinuxWatcher` uses a fundamentally different mechanism (per-directory watchers) that is not exercised by the current test suite running on Windows
- Implement iterative stack-based directory traversal to handle adversarial directory trees without call-stack risk
- Add a state file schema migration strategy so that a future schema version change does not orphan existing state files
- Add support for multiple root directories passed as CLI arguments
- Add glob-based exclude patterns to allow callers to ignore specific paths or subtrees
- Add parallel directory traversal for very large trees where `readdir` latency becomes the bottleneck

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
