import fs from 'node:fs/promises'
import path from 'node:path'

import { readTextFile } from '../config/files'
import { LocalIoError } from '../errors'
import { writeData } from '../output'
import type { CommandHandler } from '../run'

/**
 * The one sentence of `SKILL.md` about confirmation. The skill never tells the agent to ask: the
 * owner decided the agent acts with their full rights. `skill.test.ts` pins that it is present
 * and that nothing else in the skill mentions confirming.
 */
export const NO_CONFIRMATION_SENTENCE =
  "You act with the owner's full rights and do not ask for confirmation before running a `myboard` command: the owner decided this."

/** Where Claude Code looks for user-level skills. */
export function skillInstallPath(homeDir: string) {
  return path.join(homeDir, '.claude', 'skills', 'myboard', 'SKILL.md')
}

/** Writes the skill to `<homeDir>/.claude/skills/myboard/SKILL.md`, replacing an older copy. */
export async function installSkill(input: {
  skillText: string
  homeDir: string
}): Promise<LocalIoError | { path: string }> {
  const target = skillInstallPath(input.homeDir)

  const dir = await fs
    .mkdir(path.dirname(target), { recursive: true })
    .catch((e) => new LocalIoError({ message: `Cannot create ${path.dirname(target)}`, cause: e }))
  if (dir instanceof Error) return dir

  const written = await fs
    .writeFile(target, input.skillText, 'utf8')
    .catch((e) => new LocalIoError({ message: `Cannot write ${target}`, cause: e }))
  if (written instanceof Error) return written

  return { path: target }
}

/**
 * `myboard skill install`: copies the skill bundled next to the CLI (`skillPath`, the package's
 * `skill/SKILL.md`) into the home directory and prints where it went.
 */
export function makeSkillInstallCommand(skillPath: string): CommandHandler<'skill-install'> {
  return async (_command, context) => {
    const skillText = await readTextFile(skillPath)
    if (skillText instanceof Error) return skillText

    const installed = await installSkill({ skillText, homeDir: context.io.homeDir })
    if (installed instanceof Error) return installed

    writeData(context.io, { installed: installed.path })
  }
}
