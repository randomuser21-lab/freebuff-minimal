/**
 * Streams a ~50/200 KB reply through the incremental markdown renderer at
 * 100 ms flushes in one of three modes and reports each flush's render work.
 *
 *   cd cli && bun --preload ../sdk/test/setup-env.ts \
 *     scripts/bench-streaming-extra.tsx <mode> [targetKB] [bytesPerFlush]
 *
 * Modes:
 *   normal - plain markdown, no non-local markers
 *   fenced - a <script> tag inside a fenced html code block at the start
 *   raw    - a real HTML comment outside any fence at half the reply
 *
 * The clock is virtual: each flush lands 100 ms after the previous one
 * finished, so render time never eats into the stream's own cadence.
 */
import {
  createStreamingMarkdownCache,
  renderMarkdown,
  renderStreamingMarkdownIncremental,
} from '../src/utils/markdown-renderer'

const mode = (process.argv[2] ?? 'normal') as 'normal' | 'fenced' | 'raw'
const targetBytes = Number(process.argv[3] ?? 200) * 1024
const bytesPerFlush = Number(process.argv[4] ?? 400)
const FLUSH_MS = 100
const options = { codeBlockWidth: 80 }
const FENCED_SCRIPT =
  'Here is the page with its loader:\n\n```html\n<script src="/app.js"></script>\n```\n\n'
const RAW_COMMENT = '<!-- raw html marker -->\n\n'

const section = (i: number) =>
  [
    `## Step ${i}`,
    '',
    `Update **handler ${i}** so it reads \`config.items\` and returns early. See [the docs](https://example.com/${i}).`,
    '',
    '- check the input',
    '- call `validate()` first',
    '  - then log the result',
    '',
    '```ts',
    `export function handler${i}(input: Input) {`,
    '  if (!input.ok) return null',
    `  return transform(input, ${i})`,
    '}',
    '```',
    '',
    '| field | type |',
    '|---|---|',
    `| id${i} | string |`,
    '',
    '',
  ].join('\n')

let doc = '# Page update\n\n'
let markerAdded = false
for (let i = 0; doc.length < targetBytes; i++) {
  if (!markerAdded) {
    if (mode === 'fenced' && doc.length >= 0) {
      doc += FENCED_SCRIPT
      markerAdded = true
    } else if (mode === 'raw' && doc.length >= targetBytes / 2) {
      doc += RAW_COMMENT
      markerAdded = true
    }
  }
  doc += section(i)
}

let virtualNow = 0
let workStart = 0
const clock = () => virtualNow + (performance.now() - workStart)

const cache = createStreamingMarkdownCache()
const flushes: number[] = []
for (let end = bytesPerFlush; end < doc.length + bytesPerFlush; end += bytesPerFlush) {
  const content = doc.slice(0, Math.min(end, doc.length))
  workStart = performance.now()
  renderStreamingMarkdownIncremental(content, options, cache, clock)
  const ms = performance.now() - workStart
  flushes.push(ms)
  virtualNow += ms + FLUSH_MS
}

const fullStart = performance.now()
renderMarkdown(doc, options)
const fullMs = performance.now() - fullStart

const sorted = [...flushes].sort((a, b) => a - b)
const pct = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]
const total = flushes.reduce((a, b) => a + b, 0)
const lastQuarter = flushes.slice(Math.floor(flushes.length * 0.75))
const fmt = (n: number) => n.toFixed(1)
console.log(
  JSON.stringify(
    {
      mode,
      replyKB: Math.round(doc.length / 1024),
      flushes: flushes.length,
      bytesPerFlush,
      nonLocal: cache.nonLocal,
      committedKB: Math.round(cache.text.length / 1024),
      fullParseOfFinalReplyMs: fmt(fullMs),
      flushMs: {
        mean: fmt(total / flushes.length),
        p50: fmt(pct(0.5)),
        p95: fmt(pct(0.95)),
        max: fmt(sorted[sorted.length - 1]),
        meanLastQuarter: fmt(
          lastQuarter.reduce((a, b) => a + b, 0) / lastQuarter.length,
        ),
      },
      flushesOver100ms: flushes.filter((ms) => ms > FLUSH_MS).length,
      renderShareOfWallTime: fmt((100 * total) / (total + FLUSH_MS * flushes.length)) + '%',
    },
    null,
    2,
  ),
)
