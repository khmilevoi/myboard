// Installs the `myboard` CLI globally for the Node version on PATH and its Claude Code skill.
//
//   pnpm cli:install
//
// The package is packed first and the tarball installed: `npm install -g ./packages/cli` would
// keep the `catalog:` / `workspace:` specs npm cannot resolve, while `pnpm pack` rewrites them.
// Under nvm every Node version has its own global prefix, so run this again after switching.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import * as errore from 'errore'

export type InstallStep = { command: string; args: string[] }

/** A step exited non-zero (or never started); later steps were not run. */
export class InstallStepError extends errore.createTaggedError({ name: 'InstallStepError' }) {
  /** The exit status, or null when the step never started. */
  readonly status: number | null

  constructor(args: { step: string; status: number | null; cause?: unknown }) {
    const how = args.status === null ? 'could not start' : `exited with ${args.status}`
    super({ message: `${args.step} ${how}`, cause: args.cause })
    this.status = args.status
  }
}

/** `packages/cli/package.json` could not be read or carries no version. */
export class CliVersionError extends errore.createTaggedError({
  name: 'CliVersionError',
  message: 'Cannot read the CLI version from $file',
}) {}

/** Build the bundle, pack it, install the tarball globally, then install the skill. */
export function cliInstallSteps(input: {
  repoRoot: string
  packDir: string
  version: string
}): InstallStep[] {
  return [
    { command: 'pnpm', args: ['--filter', 'myboard-cli', 'build'] },
    {
      command: 'pnpm',
      args: ['--filter', 'myboard-cli', 'pack', '--pack-destination', input.packDir],
    },
    {
      command: 'npm',
      args: ['install', '-g', path.join(input.packDir, `myboard-cli-${input.version}.tgz`)],
    },
    {
      command: 'node',
      args: [
        path.join(input.repoRoot, 'packages', 'cli', 'dist', 'myboard.mjs'),
        'skill',
        'install',
      ],
    },
  ]
}

export function readCliVersion(repoRoot: string) {
  const file = path.join(repoRoot, 'packages', 'cli', 'package.json')
  const pkg = errore.try({
    try: () => JSON.parse(fs.readFileSync(file, 'utf8')) as { version?: unknown },
    catch: (e) => new CliVersionError({ file, cause: e }),
  })
  if (pkg instanceof Error) return pkg
  if (typeof pkg.version !== 'string') return new CliVersionError({ file })
  return pkg.version
}

type StepOutcome = { status: number | null; error?: Error }

/** Runs the steps in order and answers the first one that fails. */
export function runSteps(
  steps: readonly InstallStep[],
  run: (step: InstallStep) => StepOutcome,
): InstallStepError | undefined {
  for (const step of steps) {
    const outcome = run(step)
    if (outcome.status === 0) continue
    return new InstallStepError({
      step: [step.command, ...step.args].join(' '),
      status: outcome.status,
      cause: outcome.error,
    })
  }
  return undefined
}

function spawnStep(step: InstallStep): StepOutcome {
  console.log(`> ${[step.command, ...step.args].join(' ')}`)
  // `pnpm` and `npm` are .cmd shims on Windows, which only a shell can start.
  const result = spawnSync(step.command, step.args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
  return { status: result.status, error: result.error }
}

function main() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

  const version = readCliVersion(repoRoot)
  if (version instanceof Error) return version

  const packDir = errore.try({
    try: () => fs.mkdtempSync(path.join(os.tmpdir(), 'myboard-cli-pack-')),
    catch: (e) => new InstallStepError({ step: 'mkdtemp', status: null, cause: e }),
  })
  if (packDir instanceof Error) return packDir

  const failed = runSteps(cliInstallSteps({ repoRoot, packDir, version }), spawnStep)
  fs.rmSync(packDir, { recursive: true, force: true })
  return failed
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = main()
  if (result instanceof Error) {
    console.error(result.message)
    process.exitCode = 1
  }
}
