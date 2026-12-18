import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { LocalIoError } from '../errors'
import { readJsonFile, readTextFile, writePrivateJsonFile } from './files'

describe('json files', () => {
  const dirs: string[] = []

  async function tempDir() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'myboard-cli-files-'))
    dirs.push(dir)
    return dir
  }

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })))
  })

  it('round-trips a value through a private file, creating missing directories', async () => {
    const file = path.join(await tempDir(), 'boards', 'dev', 'session.json')
    const value = { cookies: { a: 'b' }, list: [1, 2] }
    expect(await writePrivateJsonFile(file, value)).toBeUndefined()
    expect(await readJsonFile(file)).toEqual(value)
  })

  it.skipIf(process.platform === 'win32')('writes the file owner-only', async () => {
    const file = path.join(await tempDir(), 'credential.json')
    await writePrivateJsonFile(file, { a: 1 })
    const stat = await fs.stat(file)
    expect(stat.mode & 0o777).toBe(0o600)
  })

  it('reads an absent file as null', async () => {
    expect(await readJsonFile(path.join(await tempDir(), 'missing.json'))).toBeNull()
  })

  it('reads a file that is not JSON as a LocalIoError', async () => {
    const file = path.join(await tempDir(), 'broken.json')
    await fs.writeFile(file, '{ nope')
    expect(await readJsonFile(file)).toBeInstanceOf(LocalIoError)
  })

  it('ignores a chmod that rejects', async () => {
    const file = path.join(await tempDir(), 'credential.json')
    const result = await writePrivateJsonFile(
      file,
      { a: 1 },
      {
        chmod: () => Promise.reject(new Error('EPERM: chmod is not supported')),
      },
    )
    expect(result).toBeUndefined()
    expect(await readJsonFile(file)).toEqual({ a: 1 })
  })

  it('reads text and reports a missing text file as a LocalIoError', async () => {
    const dir = await tempDir()
    await fs.writeFile(path.join(dir, 'a.txt'), 'hello')
    expect(await readTextFile(path.join(dir, 'a.txt'))).toBe('hello')
    expect(await readTextFile(path.join(dir, 'missing.txt'))).toBeInstanceOf(LocalIoError)
  })
})
