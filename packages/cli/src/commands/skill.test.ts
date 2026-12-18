import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { makeScriptedHttp } from '@shared/http/test/scripted-http'
import { afterEach, describe, expect, it } from 'vitest'

import { NO_CONFIRMATION_SENTENCE, installSkill, makeSkillInstallCommand } from './skill'
import { exitCode, makeTestContext } from './test-support'

const SKILL_PATH = fileURLToPath(new URL('../../skill/SKILL.md', import.meta.url))

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true, force: true })
})

async function tempHome() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mb-skill-'))
  dirs.push(dir)
  return dir
}

function installedPath(homeDir: string) {
  return path.join(homeDir, '.claude', 'skills', 'myboard', 'SKILL.md')
}

function frontmatter(text: string) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text)
  expect(match).not.toBeNull()
  return match?.[1] ?? ''
}

describe('installSkill', () => {
  it('writes the skill to <home>/.claude/skills/myboard/SKILL.md', async () => {
    const homeDir = await tempHome()

    const result = await installSkill({ skillText: 'first', homeDir })

    expect(result).toEqual({ path: installedPath(homeDir) })
    expect(await fs.readFile(installedPath(homeDir), 'utf8')).toBe('first')
  })

  it('overwrites an installed skill', async () => {
    const homeDir = await tempHome()
    await installSkill({ skillText: 'old', homeDir })

    const result = await installSkill({ skillText: 'new', homeDir })

    expect(result).toEqual({ path: installedPath(homeDir) })
    expect(await fs.readFile(installedPath(homeDir), 'utf8')).toBe('new')
  })

  it('answers a LocalIoError when the directory cannot be made', async () => {
    const homeDir = await tempHome()
    // `.claude` is a file, so `.claude/skills/myboard` cannot be created.
    await fs.writeFile(path.join(homeDir, '.claude'), 'not a directory')

    const result = await installSkill({ skillText: 'x', homeDir })

    expect(result).toBeInstanceOf(Error)
    expect((result as Error & { code: string }).code).toBe('local_io')
  })
})

describe('myboard skill install', () => {
  it('copies the bundled skill into the home directory and prints where', async () => {
    const homeDir = await tempHome()
    const t = makeTestContext({ http: makeScriptedHttp({}).http })
    const context = { ...t.context, io: { ...t.io, homeDir } }

    const result = await makeSkillInstallCommand(SKILL_PATH)({ name: 'skill-install' }, context)

    expect(exitCode(t.io, result)).toBe(0)
    expect(JSON.parse(t.out.join(''))).toEqual({ installed: installedPath(homeDir) })
    expect(await fs.readFile(installedPath(homeDir), 'utf8')).toBe(
      await fs.readFile(SKILL_PATH, 'utf8'),
    )
  })

  it('answers local_io when the bundled skill is missing', async () => {
    const homeDir = await tempHome()
    const t = makeTestContext({ http: makeScriptedHttp({}).http })
    const context = { ...t.context, io: { ...t.io, homeDir } }

    const result = await makeSkillInstallCommand(path.join(homeDir, 'missing.md'))(
      { name: 'skill-install' },
      context,
    )

    expect(exitCode(t.io, result)).toBe(1)
  })
})

describe('SKILL.md', () => {
  it('is named myboard and triggers on the board domains in Russian and English', async () => {
    const text = await fs.readFile(SKILL_PATH, 'utf8')
    const head = frontmatter(text)

    expect(head).toMatch(/^name: myboard$/m)
    const description = /^description: (.+)$/m.exec(head)?.[1] ?? ''
    for (const word of [
      'доска',
      'борда',
      'виджет',
      'кошки',
      'Офелия',
      'лоток',
      'долг',
      'вес',
      'питание',
      'паспорт',
      'лекарства',
      'board',
      'widget',
      'cats',
      'litter',
      'nutrition',
      'passport',
      'medications',
    ]) {
      expect(description).toContain(word)
    }
  })

  it('acts without asking: the one sentence about confirmation says it does not ask', async () => {
    const text = await fs.readFile(SKILL_PATH, 'utf8')

    expect(text).toContain(NO_CONFIRMATION_SENTENCE)
    expect(text.replace(NO_CONFIRMATION_SENTENCE, '')).not.toMatch(/confirm|подтвержд/i)
  })

  it('works its examples through real actions of the manifest', async () => {
    const text = await fs.readFile(SKILL_PATH, 'utf8')

    for (const call of [
      'myboard call cats.listLitters',
      'myboard call cats.litterStatus',
      'myboard call cats.clean',
      'myboard call cats.listCats',
      'myboard call cats.weigh',
      'myboard call health.importNutrition @week.json',
      'myboard widgets',
      'myboard board add',
      'myboard login --code',
    ]) {
      expect(text).toContain(call)
    }
  })
})
