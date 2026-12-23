import { runCommand, type RunCommand } from './git'

export type ProcessRow = { pid: number; ppid: number; command: string }

/** Every process with its parent and command line. Read-only; bounded by the command's time limit. */
export async function processTable(run: RunCommand = runCommand): Promise<ProcessRow[]> {
  const result = await run('ps', ['-axww', '-o', 'pid=,ppid=,command='], { timeoutMs: 4_000 })
  return result.stdout.split('\n').flatMap(line => {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), command: match[3]! }] : []
  })
}
