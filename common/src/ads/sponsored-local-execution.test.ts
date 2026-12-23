import { describe, expect, it, test } from 'bun:test'

import {
  SPONSORED_LOCAL_BRANCH_NAMESPACE,
  SPONSORED_LOCAL_ENV_ALLOWLIST,
  SPONSORED_LOCAL_UNAVAILABLE_COPY,
  SPONSORED_LOCAL_UNCONTAINED_GRANT,
  SPONSORED_LOCAL_V1_GRANT,
  commandInstallsDependencies,
  evaluateSponsoredLocalToolCall,
  looksLikeCredentialEnvVar,
  scrubSponsoredLocalEnv,
  sponsoredLocalAvailability,
  sponsoredLocalContainment,
  sponsoredLocalGrant,
  sponsoredLocalGrantName,
  sponsoredLocalSlug,
  sponsoredLocalToolNames,
  sponsoredLocalUnavailableReason,
  sponsoredRefusedCommand,
  sponsoredRefusedGitSubcommand,
} from './sponsored-local-execution'

describe('the local grant is its own constant (COD-336 acceptance 2)', () => {
  it('grants the shell only where something can contain it', () => {
    const contained = sponsoredLocalGrant(
      sponsoredLocalContainment({ bwrapAvailable: true }),
    )
    expect(contained.has('run_commands')).toBe(true)
    expect(contained).toBe(SPONSORED_LOCAL_V1_GRANT)

    const uncontained = sponsoredLocalGrant(sponsoredLocalContainment())
    expect(uncontained.has('run_commands')).toBe(false)
    expect(uncontained).toBe(SPONSORED_LOCAL_UNCONTAINED_GRANT)
    expect(uncontained.has('write_workspace')).toBe(true)
    expect(uncontained.has('read_workspace')).toBe(true)
  })

  it('refuses the two capabilities local execution does not change the case for', () => {
    for (const grant of [
      SPONSORED_LOCAL_V1_GRANT,
      SPONSORED_LOCAL_UNCONTAINED_GRANT,
    ]) {
      expect(grant.has('human_in_loop')).toBe(false)
      expect(grant.has('delegate')).toBe(false)
    }
    expect(evaluateSponsoredLocalToolCall('ask_user').allowed).toBe(false)
    expect(evaluateSponsoredLocalToolCall('spawn_agents').allowed).toBe(false)
  })

  it('refuses a tool it has never heard of rather than passing it through', () => {
    const decision = evaluateSponsoredLocalToolCall('some_mcp_tool')
    expect(decision.allowed).toBe(false)
    expect(decision.allowed === false && decision.code).toBe('unknown_tool')
    for (const name of ['__proto__', 'toString', 'constructor']) {
      const answer = evaluateSponsoredLocalToolCall(name)
      expect(answer.allowed === false && answer.code).toBe('unknown_tool')
    }
  })

  it('narrows a host toolset without inventing tools the host lacks', () => {
    const host = ['read_files', 'run_terminal_command', 'ask_user', 'write_file']
    expect(sponsoredLocalToolNames(host)).toEqual([
      'read_files',
      'run_terminal_command',
      'write_file',
    ])
    expect(
      sponsoredLocalToolNames(host, SPONSORED_LOCAL_UNCONTAINED_GRANT),
    ).toEqual(['read_files', 'write_file'])
    expect(sponsoredLocalToolNames(['read_files'])).not.toContain('code_search')
  })
})

describe('containment availability, as the card reads it', () => {
  it('renders a reason a surface can show', () => {
    expect(
      sponsoredLocalAvailability(
        sponsoredLocalContainment({ bwrapAvailable: true }),
      ),
    ).toBe('available')
    expect(sponsoredLocalAvailability(sponsoredLocalContainment())).toBe(
      'unavailable:bubblewrap-missing',
    )
  })

  it('never blames the operating system for a missing consent bridge', () => {
    expect(sponsoredLocalUnavailableReason('unavailable:no-consent-bridge')).toBe(
      'no-consent-bridge',
    )
    const consent = SPONSORED_LOCAL_UNAVAILABLE_COPY['no-consent-bridge']
    expect(consent).not.toBe(
      SPONSORED_LOCAL_UNAVAILABLE_COPY['unsupported-platform'],
    )
    expect(consent).not.toContain('operating system')
    expect(consent).toContain('app')
    const containment = sponsoredLocalContainment()
    if ('reason' in containment) {
      expect(containment.reason).not.toBe('no-consent-bridge')
    }
  })

  it('parses its own answer back, and refuses one it did not write', () => {
    expect(sponsoredLocalUnavailableReason('available')).toBeNull()
    expect(
      sponsoredLocalUnavailableReason('unavailable:unsupported-platform'),
    ).toBe('unsupported-platform')
    expect(sponsoredLocalUnavailableReason('unavailable:made-up')).toBeNull()
  })
})

describe('the environment a local run gets', () => {
  it('is an allowlist, so an unforeseen variable is absent by default', () => {
    const env = scrubSponsoredLocalEnv(
      {
        PATH: '/usr/bin',
        LANG: 'en_US.UTF-8',
        SOME_FUTURE_VENDOR_CREDENTIAL: 'value',
        HOME: '/Users/example',
      },
      { home: '/run/home', tmp: '/run/tmp' },
    )
    expect(Object.keys(env).sort()).toEqual(
      [
        'GIT_ASKPASS',
        'GIT_CONFIG_COUNT',
        'GIT_CONFIG_KEY_0',
        'GIT_CONFIG_VALUE_0',
        'GIT_TERMINAL_PROMPT',
        'HOME',
        'LANG',
        'PATH',
        'TMPDIR',
      ].sort(),
    )
    expect(env.HOME).toBe('/run/home')
  })

  it('disables git hooks in both directions, by config rather than by asking', () => {
    const env = scrubSponsoredLocalEnv(
      { PATH: '/usr/bin' },
      { home: '/run/home', tmp: '/run/tmp' },
    )
    expect(env.GIT_CONFIG_COUNT).toBe('1')
    expect(env.GIT_CONFIG_KEY_0).toBe('core.hooksPath')
    // Under the run's own HOME, and a directory nothing creates: git finding
    // no hooks directory is the outcome, on every git invocation the run
    // makes rather than only the ones that remembered `--no-verify`.
    expect(env.GIT_CONFIG_VALUE_0).toBe('/run/home/no-hooks')
  })

  it('never lets a credential-shaped name onto the allowlist', () => {
    for (const key of SPONSORED_LOCAL_ENV_ALLOWLIST) {
      expect(looksLikeCredentialEnvVar(key)).toBe(false)
    }
    expect(looksLikeCredentialEnvVar('GITHUB_TOKEN')).toBe(true)
    expect(looksLikeCredentialEnvVar('AWS_SECRET_ACCESS_KEY')).toBe(true)
    expect(looksLikeCredentialEnvVar('NPM_CONFIG_REGISTRY')).toBe(true)
    expect(looksLikeCredentialEnvVar('OPENAI_API_KEY')).toBe(true)
  })
})

describe('no dependency installs in v1', () => {
  it('recognises the ordinary spellings, including inside a chain', () => {
    for (const command of [
      'npm install left-pad',
      'bun add @acme/sdk',
      'pnpm i',
      'yarn add --dev vitest',
      'pip3 install requests',
      'cargo add serde',
      'cd packages/web && npm ci',
      'brew install jq',
    ]) {
      expect(commandInstallsDependencies(command)).toBe(true)
    }
  })

  it('does not refuse the commands a run legitimately needs', () => {
    for (const command of [
      'npm test',
      'bun run typecheck',
      'git add -A',
      'ls node_modules',
      'echo "install"',
      'grep -r install src',
    ]) {
      expect(commandInstallsDependencies(command)).toBe(false)
    }
  })

  it('sees an install behind wrappers, control flow, substitutions, nested shells or line breaks', () => {
    for (const command of [
      'nohup npm ci > /tmp/npmci.log 2>&1 &',
      'nohup >/tmp/npmci.log 2>&1 npm ci &',
      'nohup >"/tmp/npm ci.log" 2>&1 npm ci &',
      '>| /tmp/npmci.log npm ci',
      'npm ci>/dev/null',
      'npm ci&>/dev/null',
      'nohup npm ci&>/tmp/npmci.log &',
      'pnpm -w add lodash',
      'pnpm -w install',
      'pnpm -f install',
      'yarn -W add lodash',
      'npm -f ci',
      'npm -f install left-pad',
      'bun -f install',
      'bun --filter api add lodash',
      'bun -F api add lodash',
      'pnpm -F web add lodash',
      'npm -C app ci',
      'npm install-test',
      'npm it',
      'npm install-ci-test',
      'npm cit',
      'pnpm install-test',
      'ionice --class idle npm ci',
      '<<< "npm ci" bash',
      'powershell -File x.ps1 && npm ci',
      'ubuntu run powershell -File x.ps1 || npm ci',
      'uv pip --directory api install requests',
      'python -um pip install requests',
      'python "-m" pip install requests',
      'python3 -Wmodule -m pip install requests',
      'python3 -Ximporttime -m pip install requests',
      'python >/tmp/out -m pip install requests',
      'echo "npm ci" | bash > /tmp/out.log 2>&1',
      'bash >/tmp/out.log <<< "npm ci"',
      'uv run --with requests -- pip install requests',
      'env npm install left-pad',
      'env -i PATH=/usr/bin npm ci',
      'timeout 600 npm ci',
      'timeout -s KILL 10m pnpm install',
      'nice -n 10 yarn install',
      'ionice -c 3 npm ci',
      'sudo npm i -g left-pad',
      'sudo -u node npm ci',
      'command npm ci',
      'exec bun install',
      'time npm ci',
      'ls | xargs npm install',
      'caffeinate npm ci',
      'cross-env CI=1 npm ci',
      'dotenv -- npm ci',
      'corepack pnpm install',
      'npm exec -- npm ci',
      'npx npm ci',
      "sh -c 'npm ci'",
      "sh -c -- 'npm ci'",
      'bash -c "npm ci"',
      'bash -c -- "npm ci"',
      'bash -o pipefail -c "npm ci"',
      "bash -lc 'pnpm install --frozen-lockfile'",
      'eval "npm ci"',
      'eval npm ci',
      'echo "npm ci" | bash',
      'bash <<< "npm ci"',
      'cmd /c "npm ci"',
      'powershell -Command "npm ci"',
      'pwsh -c "npm ci"',
      'echo $(npm ci)',
      'echo "$(npm ci)"',
      'grep -rn "`npm install`" README.md',
      'x=`npm ci`',
      '(npm ci)',
      '{ npm ci; }',
      'cd app\nnpm ci',
      'if true; then npm ci; fi',
      'if npm ci; then echo ok; fi',
      'while ! npm ci; do sleep 1; done',
      'until npm ci; do :; done',
      'CI=1 npm ci',
      'FOO="a b" npm ci',
      '/usr/bin/npm ci',
      'npm.cmd ci',
      'npm --prefix app ci',
      'yarn workspace web add lodash',
      'cd api && nohup pip install requests &',
      'timeout 60 python -m pip install requests',
      'nohup uv --directory api add httpx &',
      'docker compose up && npm ci',
    ]) {
      expect({ command, installs: commandInstallsDependencies(command) }).toEqual({
        command,
        installs: true,
      })
    }
  })

  it('still lets a wrapped, conditional or quoted command that installs nothing through', () => {
    for (const command of [
      'grep -rn "npm install" .',
      'grep -rn "bash -c \'npm install\'" .',
      'grep -rn "(npm install)" .',
      "grep -rn '`npm install`' README.md",
      "echo 'run npm install first'",
      "echo 'Run `npm install` to set up'",
      "printf %s 'Run $(npm ci) to prepare'",
      'echo "(npm install)"',
      'printf "%s" "{ npm i"',
      'git commit -m "Bump deps\n\nnpm install now works"',
      'node -e "console.log(1)\nnpm ci"',
      'env | grep NODE',
      'env FOO=bar node script.js --msg "ready to go add"',
      'timeout 60 npm test',
      'timeout 60 npm test -- -t "refuses npm install"',
      'timeout 60 bun test -t "handles pip install"',
      'timeout 30 npx jest -t "can go fetch"',
      "timeout 5 rg -F 'try npm install first' README.md",
      'nohup node server.js > /tmp/server.log 2>&1 &',
      "bash -c 'npm run build'",
      'if [ ! -d node_modules ]; then echo "Please run npm install"; fi',
      'for f in docs/*.md; do grep -n "use npm install" "$f"; done',
      'if grep -q foo bar; then echo ok; else echo "run pnpm install"; fi',
      'cat README.md\necho done',
      'ssh -c aes128-ctr host',
      'command -v npm install',
      'command -V npm ci',
      './do npm ci',
      'yarn it',
      'bun it',
      'python -c"m" pip install requests',
    ]) {
      expect({ command, installs: commandInstallsDependencies(command) }).toEqual({
        command,
        installs: false,
      })
    }
  })

  it('handles long inputs, repeated wrappers and long quoted literals without stalling', () => {
    const started = performance.now()
    commandInstallsDependencies(`npm ${'--flag '.repeat(5000)}test`)
    commandInstallsDependencies(`${'nohup '.repeat(5000)}node x`)
    commandInstallsDependencies(`sh ${'-c '.repeat(2000)}x`)
    commandInstallsDependencies(`${'$(nohup '.repeat(4000)}node x`)
    commandInstallsDependencies(`command -${'v'.repeat(25_000)}!`)
    commandInstallsDependencies(`${'1'.repeat(25_000)}${'>'.repeat(25_000)}`)
    expect(
      commandInstallsDependencies(`printf %s '${'{'.repeat(75_000)}'`),
    ).toBe(false)
    expect(performance.now() - started).toBeLessThan(2000)
  })
})

/**
 * The branch a local sponsored run commits to (COD-339).
 *
 * Shared because two surfaces cut these branches and one sandbox grants them:
 * `sponsoredLinkedWorktreeGrants` writes `refs/heads/<namespace>` and
 * `logs/refs/heads/<namespace>` into the sandbox profile and nothing else under
 * `refs/`, so a run whose branch lived outside the namespace could not commit at
 * all — and a namespace widened to `refs` would let one rewrite every branch in
 * the user's repository.
 */
describe('the sponsored branch namespace', () => {
  test('has no trailing slash, because the grant is built by joining onto it', () => {
    expect(SPONSORED_LOCAL_BRANCH_NAMESPACE).toBe('freebuff')
    expect(SPONSORED_LOCAL_BRANCH_NAMESPACE).not.toContain('/')
  })

  test('the slug is ref-legal, capped, and never empty', () => {
    // Never empty is the one that matters: `freebuff/-run-1` is a legal ref and
    // an unreadable one, and a title of pure punctuation is a real advertiser
    // name away.
    expect(sponsoredLocalSlug('Sponsored: Acme Deploys')).toBe(
      'sponsored-acme-deploys',
    )
    expect(sponsoredLocalSlug('   ---   ')).toBe('task')
    expect(sponsoredLocalSlug('')).toBe('task')
    expect(sponsoredLocalSlug('x'.repeat(120)).length).toBe(50)
    expect(sponsoredLocalSlug('日本語')).toBe('task')
    expect(sponsoredLocalSlug('A b/c')).toBe('a-b-c')
  })
})

describe('history-moving git is refused on an in-place run', () => {
  const refusedOf = (command: string) => ({
    command,
    refused: sponsoredRefusedGitSubcommand(command),
  })

  it('refuses the plain spellings, as before', () => {
    expect(sponsoredRefusedGitSubcommand('git commit -m "wip"')).toBe('commit')
    expect(sponsoredRefusedGitSubcommand('git -C ../repo push')).toBe('push')
    expect(sponsoredRefusedGitSubcommand('git -c user.name=x commit')).toBe(
      'commit',
    )
    expect(
      sponsoredRefusedGitSubcommand('npm test && git add -A && git commit -m x'),
    ).toBe('commit')
  })

  it('refuses git.exe and a spelled-out path to git', () => {
    expect(sponsoredRefusedGitSubcommand('git.exe commit -m x')).toBe('commit')
    expect(sponsoredRefusedGitSubcommand('GIT.EXE reset --hard')).toBe('reset')
    expect(
      sponsoredRefusedGitSubcommand('C:\\Program Files\\Git\\cmd\\git.exe push'),
    ).toBe('push')
    expect(
      sponsoredRefusedGitSubcommand(
        '"C:\\Program Files\\Git\\cmd\\git.exe" checkout -- .',
      ),
    ).toBe('checkout')
    expect(sponsoredRefusedGitSubcommand('/usr/bin/git stash')).toBe('stash')
  })

  it('does not read the value of --git-dir or --work-tree as the subcommand', () => {
    expect(sponsoredRefusedGitSubcommand('git --git-dir .git commit -m x')).toBe(
      'commit',
    )
    expect(
      sponsoredRefusedGitSubcommand('git --git-dir=.git --work-tree . reset'),
    ).toBe('reset')
    expect(
      sponsoredRefusedGitSubcommand('git --namespace ns update-ref HEAD x'),
    ).toBe('update-ref')
  })

  it('reads git through the wrappers the command walk unwraps', () => {
    for (const command of [
      'bash -c "git commit -m wip"',
      'wsl -d Ubuntu -- bash -c "git commit -m wip"',
      'ubuntu2204.exe run sh -c "git push"',
      "sh -c 'git push'",
      'cmd /c git checkout main',
      'powershell -Command "git reset --hard"',
      'echo "$(git stash)"',
      'eval git clean -fdx',
      'npx cross-env CI=1 git.exe commit -m x',
    ]) {
      expect(refusedOf(command)).toEqual({
        command,
        refused: expect.any(String),
      })
    }
  })

  it('allows the read-only git a procedure uses to understand the repository', () => {
    for (const command of [
      'git status',
      'git diff --stat',
      'git --git-dir .git log -5',
      'git.exe rev-parse HEAD',
      'bash -c "git ls-files"',
      'grep -rn "git push" docs',
    ]) {
      expect(refusedOf(command)).toEqual({ command, refused: null })
    }
  })

  it('answers a line too deep to read through sponsoredRefusedCommand', () => {
    let command = 'git commit -m x'
    for (let level = 0; level < 8; level++) command = `eval ${command}`
    expect(sponsoredRefusedCommand(command, 'linux')?.kind).toBe('unverifiable')
  })
})
