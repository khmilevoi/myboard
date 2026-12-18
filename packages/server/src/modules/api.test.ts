import { describe, expect, it } from 'vitest'

import { createAccount } from '../auth/accounts'
import { PUSH_NOWHERE } from '../push/service'
import { createMemoryOps, createMemoryPubSub } from '../test/memory-ops'
import { makeModuleCronApi, makeModuleServerStorage } from './api'

describe('makeModuleServerStorage', () => {
  const setup = (scopes: readonly ('shared' | 'account')[]) => {
    const ops = createMemoryOps(createMemoryPubSub())
    const storage = makeModuleServerStorage({
      ops,
      moduleId: 'notes',
      scopes,
      viewer: { accountId: 'acc1' } as never,
      now: () => 1,
    })
    return { ops, storage }
  }

  it('writes shared and account scopes under module namespaces', async () => {
    const { ops, storage } = setup(['shared', 'account'])
    expect(await storage.shared?.set('k', 1)).toBeUndefined()
    expect(await storage.account?.set('k', 2)).toBeUndefined()
    expect(await ops.get('m:notes:s:k')).toBe('1')
    expect(await ops.get('m:notes:a:acc1:k')).toBe('2')
  })

  it('omits undeclared scopes', () => {
    const { storage } = setup(['shared'])
    expect('account' in storage).toBe(false)
    expect('shared' in storage).toBe(true)
  })
})

describe('makeModuleCronApi', () => {
  it('walks the accounts and scopes storage to the module account namespace', async () => {
    const ops = createMemoryOps(createMemoryPubSub())
    const account = await createAccount(ops, () => 1, { name: 'Ann', inviteId: 'i' })
    const api = makeModuleCronApi({
      ops,
      moduleId: 'medications',
      now: () => 2,
      push: PUSH_NOWHERE,
    })

    expect(await api.accounts.list()).toEqual([account.id])
    expect(await api.accounts.storage(account.id).set('plan', { a: 1 })).toBeUndefined()
    expect(await ops.get(`m:medications:a:${account.id}:plan`)).toBe('{"a":1}')
    expect(await api.storage.shared.set('k', 1)).toBeUndefined()
    expect(await ops.get('m:medications:s:k')).toBe('1')
    expect(api.push).toBe(PUSH_NOWHERE)
  })
})
