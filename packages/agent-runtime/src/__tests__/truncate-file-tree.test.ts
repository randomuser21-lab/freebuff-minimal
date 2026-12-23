import { expect, test } from 'bun:test'

import { truncateFileTreeBasedOnTokenBudget } from '../system-prompt/truncate-file-tree'

import type { Logger } from '@codebuff/common/types/contracts/logger'
import type { FileTreeNode, ProjectFileContext } from '@codebuff/common/util/file'

const logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
} as unknown as Logger

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
  }
  return value
}

test('filters unimportant files without mutating a frozen file tree', () => {
  const fileTree: FileTreeNode[] = [
    {
      name: 'src',
      type: 'directory',
      filePath: 'src',
      children: [
        { name: 'index.ts', type: 'file', filePath: 'src/index.ts' },
      ],
    },
    {
      name: 'cache',
      type: 'directory',
      filePath: 'cache',
      children: [
        { name: 'bundle.js.map', type: 'file', filePath: 'cache/bundle.js.map' },
      ],
    },
  ]
  deepFreeze(fileTree)
  const fileContext = {
    projectRoot: '/tmp/project',
    cwd: '/tmp/project',
    fileTree,
    fileTokenScores: {},
  } as ProjectFileContext

  const result = truncateFileTreeBasedOnTokenBudget({
    fileContext,
    tokenBudget: 100_000,
    logger,
  })

  expect(result.printedTree).toContain('index.ts')
  expect(result.printedTree).not.toContain('bundle.js.map')
  // The original tree still owns its children: filtering is side-effect free.
  expect(fileTree[1]?.children).toHaveLength(1)
})
