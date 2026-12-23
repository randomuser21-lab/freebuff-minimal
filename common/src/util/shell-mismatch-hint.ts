/**
 * A one-line hint for a failed terminal command whose output shows a syntax
 * problem the model can fix immediately.
 *
 * Conservative: only on a non-zero exit and only for exact signatures, so a
 * genuinely missing program (`pnpm: command not found`) never gets a hint.
 */

// A heredoc that never ends: bash ran the partial script, so the error blames
// the script. Either the closing line is indented or has trailing spaces (it
// must be exactly the delimiter), or the command was cut off.
const UNTERMINATED_HEREDOC =
  /here-document at line \d+ delimited by end-of-file \(wanted [`'"]([^`'"]+)[`'"]\)/

function bashHeredoc(command: string, output: string): string | undefined {
  const delimiter = UNTERMINATED_HEREDOC.exec(output)?.[1]
  if (!delimiter) return undefined
  if (
    command
      .split('\n')
      .some((line) => line !== delimiter && line.trim() === delimiter)
  )
    return `Hint: the heredoc's closing ${delimiter} line has spaces around it, so bash never saw it and ran the rest as script. Put ${delimiter} alone at the start of its line.`
  return `Hint: the heredoc never reached its closing ${delimiter} line, so bash ran a cut-off script (the command was probably truncated). Write the script to a file, then run that file.`
}

export function shellMismatchHint({
  command,
  stdout,
  stderr,
  exitCode,
}: {
  command: string
  stdout?: string
  stderr?: string
  exitCode?: number | null
}): string | undefined {
  if (typeof exitCode !== 'number' || exitCode === 0) return undefined
  return bashHeredoc(command, `${stderr ?? ''}\n${stdout ?? ''}`)
}
