import { describe, expect, test } from 'bun:test'

import { shellMismatchHint } from '../shell-mismatch-hint'

const run = (
  command: string,
  stderr: string,
  exitCode: number | null = 1,
) => shellMismatchHint({ command, stderr, exitCode })

describe('a heredoc bash never saw the end of', () => {
  const stderr =
    "bash: line 257: warning: here-document at line 1 delimited by end-of-file (wanted `PY')\nFile \"<stdin>\", line 256\nSyntaxError: unterminated triple-quoted string literal"

  test('says the command was cut off', () => {
    expect(run("python3 - <<'PY'\nprint(1)", stderr)).toContain(
      'never reached its closing PY line',
    )
  })

  test('an indented closing line is named instead of truncation', () => {
    expect(run("python3 - <<'PY'\nprint(1)\n  PY", stderr)).toContain(
      'Put PY alone at the start of its line',
    )
  })

  test('a heredoc that closed gets no hint', () => {
    expect(run('cat <<EOF\nx\nEOF', 'x')).toBeUndefined()
    expect(run('cat <<EOF\nx\nEOF', 'x', 127)).toBeUndefined()
  })

  test('on a zero or missing exit code', () => {
    expect(run('dir', 'bash: dir: command not found', 0)).toBeUndefined()
    expect(run('dir', 'bash: dir: command not found', null)).toBeUndefined()
  })
})
