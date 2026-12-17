import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { readJsonFile, writeJsonFile } from './json-file'

const schema = z.object({ a: z.number() })
let dir = ''
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hw-json-'))
})

describe('json-file', () => {
  it('round-trips a value', async () => {
    const p = path.join(dir, 'sub', 'token.json')
    expect(await writeJsonFile(p, { a: 1 })).toBeUndefined()
    expect(await readJsonFile(p, schema)).toEqual({ a: 1 })
  })
  it('missing file is null', async () => {
    expect(await readJsonFile(path.join(dir, 'nope.json'), schema)).toBeNull()
  })
  it('quarantines unparsable content', async () => {
    const p = path.join(dir, 'token.json')
    await fs.writeFile(p, '{not json')
    expect(await readJsonFile(p, schema)).toBeNull()
    expect((await fs.readdir(dir)).some((f) => f.startsWith('token.json.corrupt-'))).toBe(true)
  })
  it('quarantines schema mismatch', async () => {
    const p = path.join(dir, 'token.json')
    await fs.writeFile(p, '{"a":"x"}')
    expect(await readJsonFile(p, schema)).toBeNull()
    expect((await fs.readdir(dir)).some((f) => f.startsWith('token.json.corrupt-'))).toBe(true)
  })
  it('leaves no .tmp file', async () => {
    const p = path.join(dir, 'token.json')
    await writeJsonFile(p, { a: 2 })
    expect(await fs.readdir(dir)).toEqual(['token.json'])
  })
})
