import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { cliInstallSteps, readCliVersion, runSteps } from './cli-install'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

describe('cliInstallSteps', () => {
  it('builds, packs, installs the tarball globally, then installs the skill', () => {
    const packDir = path.join('C:', 'tmp', 'mb-pack')

    const steps = cliInstallSteps({ repoRoot: REPO_ROOT, packDir, version: '1.2.3' })

    expect(steps).toEqual([
      { command: 'pnpm', args: ['--filter', 'myboard-cli', 'build'] },
      { command: 'pnpm', args: ['--filter', 'myboard-cli', 'pack', '--pack-destination', packDir] },
      { command: 'npm', args: ['install', '-g', path.join(packDir, 'myboard-cli-1.2.3.tgz')] },
      {
        command: 'node',
        args: [path.join(REPO_ROOT, 'packages', 'cli', 'dist', 'myboard.mjs'), 'skill', 'install'],
      },
    ])
  })
})

describe('readCliVersion', () => {
  it('reads the version from packages/cli/package.json', () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'packages', 'cli', 'package.json'), 'utf8'),
    ) as { version: string }

    expect(readCliVersion(REPO_ROOT)).toBe(pkg.version)
  })

  it('answers an error when the package has no version', () => {
    const result = readCliVersion(path.join(REPO_ROOT, 'no-such-dir'))

    expect(result).toBeInstanceOf(Error)
  })
})

describe('runSteps', () => {
  const steps = [
    { command: 'a', args: ['1'] },
    { command: 'b', args: ['2'] },
    { command: 'c', args: ['3'] },
  ]

  it('runs every step in order when each succeeds', () => {
    const ran: string[] = []

    const result = runSteps(steps, (step) => {
      ran.push(step.command)
      return { status: 0 }
    })

    expect(result).toBeUndefined()
    expect(ran).toEqual(['a', 'b', 'c'])
  })

  it('stops at the first non-zero status and answers it', () => {
    const ran: string[] = []

    const result = runSteps(steps, (step) => {
      ran.push(step.command)
      return { status: step.command === 'b' ? 7 : 0 }
    })

    expect(ran).toEqual(['a', 'b'])
    expect(result).toBeInstanceOf(Error)
    expect((result as Error & { status: number }).status).toBe(7)
    expect((result as Error).message).toContain('b 2')
  })

  it('stops when a step cannot be spawned', () => {
    const result = runSteps(steps, () => ({ status: null, error: new Error('ENOENT') }))

    expect(result).toBeInstanceOf(Error)
    expect((result as Error).message).toContain('a 1')
  })
})
