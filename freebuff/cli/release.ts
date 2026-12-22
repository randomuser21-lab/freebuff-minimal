#!/usr/bin/env bun

/**
 * Freebuff CLI release script.
 *
 * Triggers the freebuff-release.yml GitHub Actions workflow in the fork to
 * build, release, and publish the Freebuff CLI assets.
 *
 * Usage:
 *   bun freebuff/cli/release.ts [version|patch|minor|major] [--ref <commit-sha-or-branch>]
 *
 * Requires:
 *   CODEBUFF_GITHUB_TOKEN environment variable
 */

import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const REPO = 'randomuser21-lab/freebuff-minimal'
const WORKFLOW = 'freebuff-release.yml'

const args = process.argv.slice(2)

let requestedVersion = 'patch'
let checkoutRef = ''

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--ref' && args[i + 1]) {
    checkoutRef = args[i + 1]!
    i++
  } else if (!args[i]!.startsWith('--')) {
    requestedVersion = args[i]!
  }
}

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const wrapperPackagePath = path.join(__dirname, 'release', 'package.json')

function log(message: string) {
  console.log(`${message}`)
}

function error(message: string): never {
  console.error(`❌ ${message}`)
  process.exit(1)
}

function formatTimestamp() {
  const now = new Date()
  const options = {
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  } as const
  return now.toLocaleDateString('en-US', options)
}

function checkGitHubToken() {
  const token = process.env.CODEBUFF_GITHUB_TOKEN
  if (!token) {
    error(
      'CODEBUFF_GITHUB_TOKEN environment variable is required but not set.\n' +
        'Please set it with your GitHub personal access token.',
    )
  }

  process.env.GITHUB_TOKEN = token
  return token
}

function resolveVersion(input: string): string {
  if (/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(input)) {
    return input
  }

  if (input !== 'patch' && input !== 'minor' && input !== 'major') {
    error(
      `Invalid version "${input}". Use an explicit version like 0.2.39-fork.2 or patch|minor|major.`,
    )
  }

  const current = (
    JSON.parse(fs.readFileSync(wrapperPackagePath, 'utf8')) as {
      version?: unknown
    }
  ).version
  if (typeof current !== 'string') {
    error('Could not read the current Freebuff wrapper version.')
  }

  const match = /^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(current)
  if (!match) {
    error(`Current Freebuff version is not valid semver: ${current}`)
  }

  const major = Number(match[1])
  const minor = Number(match[2])
  const patch = Number(match[3])
  const prerelease = match[4]
  const base = `${major}.${minor}.${patch}`

  if (input === 'major') return `${major + 1}.0.0-fork.1`
  if (input === 'minor') return `${major}.${minor + 1}.0-fork.1`

  if (prerelease) {
    const pre = /^(.*?)(\d+)$/.exec(prerelease)
    if (pre) return `${base}-${pre[1]}${Number(pre[2]) + 1}`
    return `${base}-${prerelease}.1`
  }
  return `${major}.${minor}.${patch + 1}-fork.1`
}

function triggerWorkflow(version: string, ref: string) {
  if (!process.env.GITHUB_TOKEN) {
    error('GITHUB_TOKEN environment variable is required but not set')
  }

  try {
    const payload = JSON.stringify({
      ref: ref || 'main',
      inputs: {
        version,
        checkout_ref: ref,
      },
    })

    const response = execFileSync(
      'curl',
      [
        '-s',
        '-w',
        'HTTP Status: %{http_code}',
        '-X',
        'POST',
        '-H',
        'Accept: application/vnd.github.v3+json',
        '-H',
        `Authorization: token ${process.env.GITHUB_TOKEN}`,
        '-H',
        'Content-Type: application/json',
        `https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`,
        '--data',
        payload,
      ],
      { encoding: 'utf8' },
    )

    if (response.includes('workflow_dispatch')) {
      log(`⚠️  Workflow dispatch failed: ${response}`)
      log(
        `Please manually trigger the workflow at: https://github.com/${REPO}/actions/workflows/${WORKFLOW}`,
      )
    } else {
      log('🎉 Freebuff release workflow triggered!')
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    log(`⚠️  Failed to trigger workflow automatically: ${message}`)
    log(
      `You may need to trigger it manually at: https://github.com/${REPO}/actions/workflows/${WORKFLOW}`,
    )
  }
}

async function main() {
  log('🚀 Initiating Freebuff release...')
  log(`Date: ${formatTimestamp()}`)

  checkGitHubToken()
  log('✅ Using local CODEBUFF_GITHUB_TOKEN')

  const version = resolveVersion(requestedVersion)
  log(`Release version: ${version}`)
  if (checkoutRef) {
    log(`Building from ref: ${checkoutRef}`)
  }

  triggerWorkflow(version, checkoutRef)

  log('')
  log(
    `Monitor progress at: https://github.com/${REPO}/actions/workflows/${WORKFLOW}`,
  )
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err)
  error(`Release failed: ${message}`)
})
