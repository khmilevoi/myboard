import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { parseCliArgs, type Command, type CommandName } from '@cli/args'
import { loginWithAddCode } from '@cli/auth/add-code'
import { boardAddCommand, boardRmCommand } from '@cli/commands/board'
import { boardsCommand } from '@cli/commands/boards'
import { callCommand } from '@cli/commands/call'
import { describeCommand } from '@cli/commands/describe'
import type { BoardTarget } from '@cli/config/profiles'
import { makeCommandContext, type CliIo, type CommandHandler } from '@cli/run'
import { AgentBoardsSchema, AgentManifestSchema, AgentPlacedSchema } from '@shared/agent/contract'
import { CSRF_HEADER, CSRF_HEADER_VALUE } from '@shared/http/csrf'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { mintAddToken } from '../auth/add-tokens'
import { productionModuleServerRegistry } from '../modules/production-registry'
import { productionScopedOwners } from '../storage/production-scoped-owners'
import { startTestApp, type TestApp } from '../test/app-fixture'
import { productionWidgetServerRegistry } from '../widgets/production-registry'
import { serverWidgetCatalog } from '../widgets/widget-catalog.generated'

/**
 * The CLI's own transport, login flow and command handlers against the real app over HTTP: each
 * command builds a fresh context from the board store on disk, exactly like one `myboard` run.
 */
describe('the myboard CLI against the real server app', () => {
  let app: TestApp
  let home: string
  let target: BoardTarget
  let owner: { accountId: string; cookie: string }
  let credentialId: string
  let catId: string
  let instanceId: string

  beforeAll(async () => {
    app = await startTestApp({
      moduleRegistry: productionModuleServerRegistry,
      widgetRegistry: productionWidgetServerRegistry,
      scopedOwners: productionScopedOwners,
      widgetCatalog: serverWidgetCatalog,
    })
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'myboard-cli-e2e-'))
    // The fixture's auth config expects origin `http://localhost` and rpID `localhost`.
    target = { name: 'test', url: app.base, origin: 'http://localhost' }
    owner = await app.seedSession('Owner')
  })

  afterAll(async () => {
    await app.close()
    await fs.rm(home, { recursive: true, force: true })
  })

  function makeIo() {
    const out: string[] = []
    const err: string[] = []
    const io: CliIo = {
      stdout: (text) => out.push(text),
      stderr: (text) => err.push(text),
      readStdin: async () => '',
      env: { MYBOARD_HOME: home },
      homeDir: home,
      hostname: 'e2e-pc',
      fetch: globalThis.fetch,
      now: () => Date.now(),
      sleep: async () => {},
    }
    return { io, out, err }
  }

  /** One CLI run: parse argv, build the context from disk, run the handler, persist the jar. */
  async function run<N extends CommandName>(
    handler: CommandHandler<N>,
    argv: readonly string[],
  ): Promise<unknown> {
    const parsed = parseCliArgs(argv)
    if (parsed instanceof Error) throw parsed
    const { io, out, err } = makeIo()
    const context = await makeCommandContext(target, io)
    if (context instanceof Error) throw context

    const result = await handler(parsed.command as Extract<Command, { name: N }>, context)
    const persisted = await context.persist()
    if (result instanceof Error)
      throw new Error(`${argv.join(' ')}: ${err.join('')}`, { cause: result })
    if (persisted instanceof Error) throw persisted
    expect(err).toEqual([])
    return JSON.parse(out.join('')) as unknown
  }

  async function ownerFetch(method: string, url: string, body?: unknown) {
    return fetch(`${app.base}${url}`, {
      method,
      headers: {
        cookie: owner.cookie,
        [CSRF_HEADER]: CSRF_HEADER_VALUE,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  }

  it('logs in with an add-device code the owner approves', async () => {
    const { code } = await mintAddToken(app.ops, Date.now, {
      accountId: owner.accountId,
      ttlMs: 300_000,
    })
    const { io } = makeIo()
    const context = await makeCommandContext(target, io)
    if (context instanceof Error) throw context

    const pendingLabels: string[] = []
    const approvals: Promise<Response>[] = []
    const approve = async () => {
      const res = await ownerFetch('GET', '/api/auth/devices')
      expect(res.status).toBe(200)
      const { devices } = (await res.json()) as {
        devices: { credentialId: string; status: string; label: string }[]
      }
      const pending = devices.find((device) => device.status === 'pending')
      if (pending === undefined) throw new Error('no pending device')
      const approved = await ownerFetch(
        'POST',
        `/api/auth/devices/${encodeURIComponent(pending.credentialId)}/approve`,
      )
      expect(approved.status).toBe(200)
      return approved
    }

    const result = await loginWithAddCode({
      http: context.http,
      store: context.store,
      target,
      code,
      hostname: io.hostname,
      now: io.now,
      sleep: async () => {
        await Promise.all(approvals)
      },
      onPending: (label) => {
        pendingLabels.push(label)
        approvals.push(approve())
      },
      warn: (text) => io.stderr(`${text}\n`),
      persist: context.persist,
      pollIntervalMs: 0,
    })
    if (result instanceof Error) throw result
    await Promise.all(approvals)

    expect(pendingLabels).toEqual(['CLI · e2e-pc'])
    const credential = await context.store.readCredential()
    if (credential instanceof Error) throw credential
    expect(credential?.credentialId).toBe(result.credentialId)
    credentialId = result.credentialId

    const jar = await context.store.readJar()
    if (jar instanceof Error) throw jar
    expect(jar.header()).toMatch(/mb_session=/)
  })

  it('describes the manifest as JSON', async () => {
    const manifest = AgentManifestSchema.parse(await run(describeCommand, ['describe', '--json']))
    const cats = manifest.modules.find((module) => module.id === 'cats')
    expect(cats?.actions.map((action) => action.name)).toContain('listCats')
  })

  it('adds a cat and lists it as active', async () => {
    const added = (await run(callCommand, [
      'call',
      'cats.addCat',
      '{"name":"Тест","litter":{"kind":"new"}}',
    ])) as { ok: boolean; catId: string }
    expect(added.ok).toBe(true)
    expect(typeof added.catId).toBe('string')
    catId = added.catId

    const listed = (await run(callCommand, ['call', 'cats.listCats'])) as {
      cats: { id: string; name: string; status: string }[]
    }
    expect(listed.cats).toContainEqual(
      expect.objectContaining({ id: catId, name: 'Тест', status: 'active' }),
    )
  })

  it('places, lists and removes a widget on the shared board', async () => {
    const seeded = await ownerFetch('PUT', `/api/storage/${encodeURIComponent('root:boards')}`, {
      value: [{ id: 'b1', name: 'Home', instances: [], layout: [] }],
    })
    expect(seeded.status).toBe(204)

    const placed = AgentPlacedSchema.parse(await run(boardAddCommand, ['board', 'add', 'clock']))
    expect(placed.boardId).toBe('b1')
    expect(placed.instance.typeId).toBe('clock')
    instanceId = placed.instance.id

    const listed = AgentBoardsSchema.parse(await run(boardsCommand, ['boards']))
    const homeBoard = listed.boards.find((board) => board.id === 'b1')
    expect(homeBoard?.instances).toContainEqual(
      expect.objectContaining({ id: instanceId, typeId: 'clock', title: 'Часы' }),
    )

    expect(await run(boardRmCommand, ['board', 'rm', instanceId])).toEqual({
      removed: instanceId,
      boardId: 'b1',
    })
    const after = AgentBoardsSchema.parse(await run(boardsCommand, ['boards']))
    expect(after.boards.find((board) => board.id === 'b1')?.instances).toEqual([])
  })

  it('signs in again with the saved passkey when the session is gone', async () => {
    const savedSession = async () => {
      const { io } = makeIo()
      const context = await makeCommandContext(target, io)
      if (context instanceof Error) throw context
      const jar = await context.store.readJar()
      if (jar instanceof Error) throw jar
      const credential = await context.store.readCredential()
      if (credential instanceof Error) throw credential
      return { cookie: jar.header(), credentialId: credential?.credentialId }
    }
    const before = await savedSession()
    expect(before.cookie).toMatch(/mb_session=/)

    const sessionKeys = await app.ops.scanKeys('session:')
    expect(sessionKeys.length).toBeGreaterThan(0)
    for (const key of sessionKeys) await app.ops.del(key)

    const listed = AgentBoardsSchema.parse(await run(boardsCommand, ['boards']))
    expect(listed.boards.map((board) => board.id)).toContain('b1')

    // A fresh session was minted for the same passkey and saved for the next run.
    const after = await savedSession()
    expect(after.cookie).toMatch(/mb_session=/)
    expect(after.cookie).not.toBe(before.cookie)
    expect(after.credentialId).toBe(credentialId)
    expect(await app.ops.scanKeys('session:')).not.toEqual([])
  })
})
