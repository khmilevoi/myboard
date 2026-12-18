import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { LocalIoError, UsageError } from '../errors'
import { BUILT_IN_BOARDS, readCliConfig, resolveBoardTarget } from './profiles'

describe('resolveBoardTarget', () => {
  it('defaults to prod', () => {
    expect(resolveBoardTarget({ flag: null, env: undefined, config: {} })).toEqual({
      name: 'prod',
      url: BUILT_IN_BOARDS.prod,
      origin: 'https://board.iiskelo.com',
    })
  })

  it('uses the config default when nothing else is given', () => {
    expect(
      resolveBoardTarget({ flag: null, env: undefined, config: { default: 'dev' } }),
    ).toMatchObject({ name: 'dev', url: BUILT_IN_BOARDS.dev })
  })

  it('lets MYBOARD_BOARD beat the config default', () => {
    expect(
      resolveBoardTarget({ flag: null, env: 'branch', config: { default: 'dev' } }),
    ).toMatchObject({ name: 'branch' })
  })

  it('lets --board beat MYBOARD_BOARD', () => {
    expect(resolveBoardTarget({ flag: 'local', env: 'branch', config: {} })).toMatchObject({
      name: 'local',
      url: 'http://localhost:5173',
      origin: 'http://localhost:5173',
    })
  })

  it('accepts a URL and names it after its host', () => {
    expect(
      resolveBoardTarget({ flag: 'https://localhost:8080', env: undefined, config: {} }),
    ).toEqual({
      name: 'url-localhost_8080',
      url: 'https://localhost:8080',
      origin: 'https://localhost:8080',
    })
  })

  it('rejects a malformed URL', () => {
    const result = resolveBoardTarget({ flag: 'https://', env: undefined, config: {} })
    expect(result).toBeInstanceOf(UsageError)
  })

  it('lets a config board override a built-in one', () => {
    const config = { boards: { dev: { url: 'http://pi.local:8080' } } }
    expect(resolveBoardTarget({ flag: 'dev', env: undefined, config })).toEqual({
      name: 'dev',
      url: 'http://pi.local:8080',
      origin: 'http://pi.local:8080',
    })
  })

  it('resolves a board that only the config names', () => {
    const config = { default: 'home', boards: { home: { url: 'https://home.example' } } }
    expect(resolveBoardTarget({ flag: null, env: undefined, config })).toMatchObject({
      name: 'home',
      origin: 'https://home.example',
    })
  })

  it('rejects an unknown name and lists the known ones', () => {
    const result = resolveBoardTarget({
      flag: 'nope',
      env: undefined,
      config: { boards: { home: { url: 'https://home.example' } } },
    })
    expect(result).toBeInstanceOf(UsageError)
    if (!(result instanceof UsageError)) return
    expect(result.code).toBe('unknown_board')
    expect(result.message).toContain('prod')
    expect(result.message).toContain('home')
  })
})

describe('readCliConfig', () => {
  const dirs: string[] = []

  async function tempHome() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'myboard-cli-config-'))
    dirs.push(dir)
    return dir
  }

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })))
  })

  it('reads an absent file as an empty config', async () => {
    expect(await readCliConfig(await tempHome())).toEqual({})
  })

  it('reads the default and the named boards', async () => {
    const home = await tempHome()
    const config = { default: 'home', boards: { home: { url: 'https://home.example' } } }
    await fs.writeFile(path.join(home, 'config.json'), JSON.stringify(config))
    expect(await readCliConfig(home)).toEqual(config)
  })

  it('rejects a config of the wrong shape', async () => {
    const home = await tempHome()
    await fs.writeFile(path.join(home, 'config.json'), JSON.stringify({ boards: { x: 'url' } }))
    expect(await readCliConfig(home)).toBeInstanceOf(LocalIoError)
  })

  it('rejects a board name that is not a safe directory name', async () => {
    const home = await tempHome()
    const config = { boards: { '../escape': { url: 'https://home.example' } } }
    await fs.writeFile(path.join(home, 'config.json'), JSON.stringify(config))
    expect(await readCliConfig(home)).toBeInstanceOf(LocalIoError)
  })
})
