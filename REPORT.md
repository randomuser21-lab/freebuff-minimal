# CPU hotspot correction report

Work performed in `/tmp/freebuff-fix` (copy of `/home/lancelot/projet/freebuff-minimal`; original project untouched).

## Corrections implemented

### 1. Fence-aware non-local markdown detection
File: `cli/src/utils/markdown-renderer.tsx`

- Replaced raw regex test `NON_LOCAL_MARKDOWN.test(content.slice(cache.text.length))` with `hasNonLocalMarkdown(content, cache.text.length)`.
- `matchOutsideFences()` scans line by line while tracking fenced code blocks via the existing `nextOpenFence()` semantics.
- `<!--`, `<?`, `<![CDATA[`, `<script|pre|style|textarea>`, and link/footnote definitions now trigger non-local mode only when they appear **outside** a fenced code block.
- Applied the same fence-aware scan to the post-commit `DEFINITION` check so definitions inside code fences do not discard the committed prefix.

This fixes the main CPU regression: a reply showing an HTML code sample such as ```` ```html\n<script ...>```` previously disabled incremental commits for the rest of the reply and reparsed the whole reply every 250ms (or every 2x parse cost).

### 2. Stable `messageTree` for flat transcripts
File: `cli/src/utils/message-tree-utils.ts`

- `buildMessageTree()` now returns a module-level `EMPTY_MESSAGE_TREE` when no message has `parentId`.
- Flat transcripts no longer get a new `Map` identity on every 100ms streaming flush, so `Chat`'s `useLayoutEffect` does not push a changed `messageTree` into the message-block store and rerender every visible message subscriber at 10Hz.
- Nested/agent message trees still allocate and populate normally.

### 3. Incremental/memoized markdown for `AgentMessage`
File: `cli/src/components/message-with-agents.tsx`

- Replaced the direct synchronous `renderMarkdown(rawDisplayContent, ...)` call on every render with the existing `ContentWithMarkdown` component (which uses the incremental streaming cache and memoizes parsing).
- Memoized `agentPalette` with `useMemo` so palette identity stays stable.

## Benchmark method

Benchmarks run under Bun with the repo preload `sdk/test/setup-env.ts`.

Added in `/tmp/freebuff-fix/cli/scripts/bench-streaming-extra.tsx`:
- same synthetic markdown document as the repo bench (`bench-streaming-markdown.tsx`)
- 400 bytes per flush, virtual 100ms cadence
- 50KB and 200KB replies
- three modes:
  - `normal`: no non-local markers
  - `fenced`: `<script>` inside a fenced `html` code block at the start
  - `raw`: real `<!-- ... -->` outside any fence at 50% of the reply

Before = unmodified copy; After = modified copy with the three corrections above.

## Full benchmark comparisons

### 50 KB — Before vs After

| Mode | nonLocal (before → after) | Committed KB (before → after) | Mean ms | p50 ms | p95 ms | Max ms | Last-quarter mean ms | Flushes >100ms | Render share |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| normal | false → false | 50 → 50 | 7.2 → 7.9 | 6.7 → 7.4 | 8.8 → 11.8 | 38.3 → 41.8 | 8.1 → 9.4 | 0 → 0 | 6.7% → 7.3% |
| **fenced** | **true → false** | **0 → 50** | **27.7 → 8.8 (-68.2%)** | 0.0 → 8.2 | **143.4 → 13.3 (-90.7%)** | **187.5 → 46.4 (-75.3%)** | **42.8 → 10.4 (-75.7%)** | **14 → 0** | **21.7% → 8.1%** |
| raw | true → true | 25 → 25 | 11.6 → 12.1 | 5.2 → 5.7 | 62.1 → 71.0 | 84.4 → 88.3 | 22.7 → 23.9 | 0 → 0 | 10.4% → 10.8% |

Full parse of final reply (same parser, run-to-run variance): normal 181.3 → 230.5 ms; fenced 157.0 → 218.7 ms; raw 187.3 → 211.8 ms.

### 200 KB — Before vs After

| Mode | nonLocal (before → after) | Committed KB (before → after) | Mean ms | p50 ms | p95 ms | Max ms | Last-quarter mean ms | Flushes >100ms | Render share |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| normal | false → false | 200 → 200 | 15.2 → 16.0 | 14.5 → 15.7 | 26.2 → 26.7 | 49.6 → 53.0 | 24.1 → 24.7 | 0 → 0 | 13.2% → 13.8% |
| **fenced** | **true → false** | **0 → 200** | **42.6 → 15.4 (-63.8%)** | 0.0 → 15.0 | **344.5 → 26.1 (-92.4%)** | **817.9 → 48.6 (-94.1%)** | **48.0 → 24.2 (-49.6%)** | **61 → 0** | **29.9% → 13.3%** |
| raw | true → true | 100 → 100 | 23.5 → 24.4 | 6.3 → 6.7 | 168.4 → 162.3 | 365.9 → 367.1 | 45.3 → 44.7 | 40 → 43 | 19.0% → 19.6% |

Full parse of final reply: normal 836.3 → 831.3 ms; fenced 769.0 → 919.6 ms; raw 769.5 → 915.0 ms (noise; parser unchanged).

### Repo's exact benchmark (`cli/scripts/bench-streaming-markdown.tsx`), fenced `<script>` at 0 KB

| Size | Metric | Before | After | Change |
|---|---|---:|---:|---:|
| 50 KB | mean flush | 28.8 ms | 7.1 ms | -75.3% |
| 50 KB | p95 flush | 161.0 ms | 11.1 ms | -93.1% |
| 50 KB | max flush | 237.0 ms | 31.3 ms | -86.8% |
| 50 KB | flushes >100ms | 16 | 0 | eliminated |
| 50 KB | render share | 22.3% | 6.7% | -70.0% |
| 200 KB | mean flush | 43.9 ms | 15.7 ms | -64.2% |
| 200 KB | p95 flush | 334.8 ms | 27.1 ms | -91.9% |
| 200 KB | max flush | 795.0 ms | 45.9 ms | -94.2% |
| 200 KB | flushes >100ms | 62 | 0 | eliminated |
| 200 KB | render share | 30.5% | 13.6% | -55.4% |

Repo benchmark normal 200 KB (`scriptAt=9999`): before mean 16.1 / p95 26.9 / max 54.8 ms, after mean 15.9 / p95 27.2 / max 56.1 ms — unchanged within noise.

## Correctness / behavior checks

Fence-aware detection checks:
- fenced `<script>`: `nonLocal=false`, committed entire 200KB reply
- real `<!-- comment -->` outside fence: `nonLocal=true`, committed 100KB prefix before marker
- `<!-- x -->` inside fence: `nonLocal=false`
- `[a]: b` definition inside fence: `nonLocal=false`

Message tree:
- `buildMessageTree(flatMessages).tree === buildMessageTree(flatMessages).tree` → `true`
- child tree still populated (`size=1` for one child with `parentId`)

Tests:
- `cli/src/utils/__tests__/streaming-markdown-incremental.test.tsx`: 24 pass, 0 fail
- `cli/src/components/__tests__/message-with-agents.test.tsx`: 21 pass, 0 fail

Typecheck:
- `bun run typecheck` in the copy fails on pre-existing environment/project errors unrelated to changed files (`stableTypeOrdering` tsconfig option, missing `@types/react-dom`, generic `Buffer`/`Uint8Array` errors). No reported errors pointed at the modified files.
