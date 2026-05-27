# CLAUDE.md — Working Instructions for fs-observer

## Behavioral Rules

### Safety
- Never delete files without explicit approval
- Never install new dependencies unless explicitly requested
- Never run destructive shell commands
- Only allowed external dependencies: `p-limit`, `vitest`
- Everything else must use Node.js built-ins

### Edit Rules
- Prefer minimal and localized changes
- Only edit files directly related to the current subtask
- Explain planned changes before applying them
- Do not rewrite working code unnecessarily
- Preserve existing architecture and conventions

### Communication Style
- Be concise and technical
- Explain reasoning before major changes
- Ask for clarification when uncertain
- Do not claim code works unless tests pass

### Coding Style
- Use `async/await` — never raw `.then()` chains
- Use `const` by default — `let` only when reassignment is necessary
- Use early returns to avoid nested `if` blocks
- Prefer explicit types over inferred types for function signatures
- No `any` types — ever
- One export per file — keep modules focused
- Use named exports, not default exports (exception: `index.ts`)
- Descriptive variable names — no single letter variables except loop indices
- Keep functions small — if a function exceeds 30 lines, consider splitting it
- No inline comments in code — code should be self-documenting through
  descriptive names and small focused functions
- Exception: a single top-level JSDoc comment per module describing its
  responsibility is allowed

---

## Project Rules

### Overview
A CLI tool that discovers, watches, and normalises JSON configuration files
scattered across a directory tree. Emits NDJSON to stdout. Warnings and errors
go to stderr. The two streams must never be mixed.

### Language & Runtime
- TypeScript (strict mode)
- Node.js — use native `node:fs`, `node:path`, `node:crypto` wherever possible
- No file-watching libraries (chokidar, nsfw, etc.) — use `fs.watch` directly

### Architecture — The Golden Rule
**`index.ts` is the orchestrator. It wires modules together but contains no
business logic.** If you find yourself writing an `if` statement or a loop in
`index.ts` that isn't about sequencing steps, extract it into a module first.

Each module has a single responsibility:
| Module | Responsibility |
|---|---|
| `crawler.ts` | Traverse directory tree, yield config file paths |
| `watcher/` | Watch for filesystem changes, emit raw events |
| `state.ts` | Read and write persisted state file |
| `diff.ts` | Compare persisted state against fresh crawl |
| `fingerprint.ts` | Compute SHA-256 fingerprint of file content |
| `emitter.ts` | Format and write NDJSON records to stdout/stderr |
| `types.ts` | All shared TypeScript interfaces — no logic here |

### Output Contract
- **stdout**: NDJSON only — one JSON object per line, no other output ever
- **stderr**: warnings and errors only — never mixed into stdout
- Every stdout record must conform to the schema in `types.ts`
- Use `emitter.ts` for all output — never call `console.log` directly anywhere
  else in the codebase

### Schema Rules
- Every record includes: `schemaVersion`, `type`, `source`, `path`, `timestamp`
- `fingerprint` format: `"sha256:<hex>"` — always include the algorithm prefix
- `timestamp` format: ISO 8601 UTC — use `new Date().toISOString()`
- `modified` records include both current and previous fingerprint and config
- `deleted` records have no payload beyond the base envelope

### Crawler Rules
- Use an `AsyncGenerator` to yield paths as they are discovered (producer)
- Use `p-limit` with concurrency limit of 20 for file processing (consumer)
- Traversal is sequential inside the generator
- Do not follow symlinks
- Skip files larger than 1MB — emit a warning to stderr
- Skip files with invalid JSON — emit a warning to stderr

### Watcher Rules
- Export an `IWatcher` interface from `watcher/IWatcher.ts`
- Use `watcher/factory.ts` to select implementation based on `process.platform`
- `RecursiveWatcher` for `darwin` and `win32` — uses `fs.watch` recursive
- `LinuxWatcher` for `linux` — manually watches each subdirectory, handles
  newly created subdirectories by registering them immediately
- Debounce all events with a 100ms window — editors emit multiple raw events
  per logical save

### State File Rules
- Location: `~/.config/fs-observer/state.json`
- Never inside the watched directory tree — would cause self-triggering
- Write state after every crawl and after every change event
- If state file is missing or corrupt on startup — treat as empty state,
  emit all discovered files as `created` events with `source: "startup_diff"`
- State file is an internal implementation detail — not part of output contract

### Error Handling Rules
- All errors go to stderr as NDJSON — never throw unhandled rejections
- Fatal errors (root dir missing) → log to stderr, exit with code 1
- Non-fatal errors (bad JSON, permission denied) → log to stderr, continue
- Never let a single bad file crash the process

### Testing Rules
- Use Vitest
- Test files live in `tests/` and mirror the module they test
- Each module must have at least a happy path test
- Prefer testing modules in isolation — mock `fs` where needed
- Do not test `index.ts` directly — it is tested implicitly via module tests
- Tests are written before implementation in a separate subtask batch

### Future Features (do not implement, document only)
- Multiple root directories
- Exclude patterns (glob-based filtering)
- State file schema migration
- Parallel directory traversal for very large trees
- Separate report file output
- Exclude patterns for state file location