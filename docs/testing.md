# Testing

## What is worth a test

Tests are not free: each one is typechecked, run in CI and kept green by whoever
touches the code next. Write a test when its failure would mean a real incident:

- **Money**: billing, credits, quotas, ad spend, pricing.
- **Access**: auth, permissions, rate limits, free-mode gates.
- **Data loss or corruption**: files, git state, anything that deletes or sends
  twice.
- **Security**: sandboxing, consent, secrets or private code reaching a bundle.
- **Contracts**: the wire format between the CLI/SDK and the server, a provider
  API, or a persisted file format.
- **Logic with real branching**: parsers, reducers, state machines, selection,
  retries, concurrency. Test the pure function directly.
- **A bug that reached users**, as one test at the lowest level that reproduces
  it.

Do not write tests for how the UI looks or is arranged, for static copy, for
presentational wiring, for markup snapshots, or for what the typechecker
already proves. A test that reads source files and matches strings breaks on
every refactor and proves nothing.

Rules of thumb:

- **Put logic where it is cheap to test**: extract the decision into a pure
  function instead of mounting a React tree.
- **Prefer dependency injection over module mocking**; define contracts in
  `common/src/types/contracts/`.
- Use `spyOn()` only for globals or legacy seams, and restore it in `afterEach`.
- A property-based test runs with a fixed `seed` and modest `numRuns`, so it
  fails the same way on every run.
- **Fewer, not more, when fixing a bug**: one failing-then-passing case.
- **A change to how something looks needs no new test and may delete one.**

CLI hook testing note: React 19 + Bun + RTL `renderHook()` is unreliable;
prefer integration tests via components for hook behavior.

## Test environment

`@codebuff/common`'s `env.ts` validates the `NEXT_PUBLIC_*` variables at
**import** time and throws if any are missing. Bun only loads `.env` files from
the process cwd, so every package defines its own `bunfig.toml` preloading the
shared fixture `sdk/test/setup-env.ts`, which supplies placeholder values for
every required variable. Placeholders only: tests must never need real
credentials, so `bun test` behaves the same in a fresh worktree as in a
provisioned checkout. A missing preload shows up as an unhandled import error,
not a test failure, so check the top of the output when a file seems to run no
tests.

`cli/bunfig.toml` adds two more preloads: `test/setup-scm-loader.ts` for the
`.scm` queries pulled in through the SDK barrel, and
`cli/test/setup-agents-artifact.ts`, which builds the gitignored
`bundled-agents.generated.ts` on demand.

Tests that genuinely need a service should skip cleanly and say why, but never
silently in CI. Gate on **reachability**, never on the presence of an env
variable.

## Running the suites

Each package runs its own tests (`bun run test` inside the package directory):

```bash
(cd common && bun run test)
(cd packages/agent-runtime && bun run test)
(cd packages/code-map && bun run test)
(cd packages/llm-providers && bun run test)
(cd sdk && bun run test)
(cd cli && bun run test)
```

These are the same commands `.github/workflows/ci.yml` runs. Notes:

- `test:files` lists the files passed to `bun test`; integration tests
  (`*.integration.test.*`) and `freebuff/e2e/**` are excluded.
- `cli` and `common` run with `--parallel=4` (isolated worker processes);
  `test:serial` runs a single process when debugging order-dependent state.
- Bun 1.4.4 ignores `[test].exclude` in `bunfig.toml`; that is why the package
  scripts filter files with `find` instead of relying on it.

Checks run in CI before and after the tests:

```bash
bunx tsc -b
bunx eslint cli/src common/src packages sdk/src evals --quiet
bun run build:sdk
bun freebuff/cli/build.ts 0.0.0-ci
cli/bin/freebuff --version
bun cli/scripts/smoke-binary.ts cli/bin/freebuff
```

CI sets the `NEXT_PUBLIC_*` variables job-wide, but runs the unit tests with
`NEXT_PUBLIC_CB_ENVIRONMENT=test`: `IS_TEST` gates device-key registration, ad
reporting and logger file writes, and tests expect it to be true. The build
step keeps `prod`.

## Smoke-testing the binary

`bun freebuff/cli/build.ts <version>` compiles `cli/bin/freebuff` (requires the
`NEXT_PUBLIC_*` placeholders, see `.github/workflows/ci.yml` for values).
`cli/scripts/smoke-binary.ts` then spawns the binary, checks tree-sitter
initialisation and dotenv isolation, and waits for the landing screen.

The installer builds the same binary from source when no release asset exists.
To exercise `install.sh` without touching your real home or network:

```bash
env HOME=/tmp/fb-home FREEBUFF_SOURCE_DIR="$PWD" \
  FREEBUFF_BUN="$(command -v bun)" sh ./install.sh
```

## CLI tmux testing

For terminal UI behavior, use the helper scripts in `scripts/tmux/`. They handle
bracketed paste and session capture: sessions are stored as YAML under
`debug/tmux-sessions/` and can be viewed with
`bun scripts/tmux/tmux-viewer/index.tsx`. See `scripts/tmux/README.md`.

```bash
SESSION=$(./scripts/tmux/tmux-cli.sh start --name cli-check -w 160 -h 40 --wait 6)
./scripts/tmux/tmux-cli.sh capture "$SESSION" --label initial
./scripts/tmux/tmux-cli.sh send "$SESSION" "Search for getAgentBaseName and report what you find" --wait-idle 4
./scripts/tmux/tmux-cli.sh capture "$SESSION" --label after-search --wait 2
./scripts/tmux/tmux-cli.sh stop "$SESSION"
```

Prefer a small local harness over a live model-backed run when it can verify
the change, and assert on concrete strings in the saved capture file.

## When a test is flaky

Load is a magnifier, not a cause: a suite that only fails on a busy machine is
exposing a real shared-state or timing defect. Before blaming the machine:

1. **Shared state between concurrent runs** — hardcoded ports, shared temp
   directories, fixtures written to fixed paths. Bind port `0` and read back the
   port actually assigned.
2. **Sampling waits instead of listening** — poll a signal the system emits
   (process `exited`, event bus) with a wall-clock deadline that names what it
   was waiting for. Always surface a child process's stderr and exit status.
3. **Mocks leaking across a process** — a `mock.module()` lasts for the rest of
   the `bun test` process and `mock.restore()` does not undo it; prefer
   injection, or restore globals explicitly in `afterEach`.
