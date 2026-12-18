import type { HttpLike } from '@shared/http/client'
import { describe, expect, it, vi } from 'vitest'

import { makeRootWorkerRetirement, type RegistrationLike } from './root-worker'

const ORIGIN = 'https://board.example'
const OLD_ENDPOINT = 'https://fcm.googleapis.com/fcm/send/root'

function registration(scope: string, endpoint: string | null) {
  const unsubscribe = vi.fn(async () => true)
  const reg = {
    scope: `${ORIGIN}${scope}`,
    pushManager: {
      getSubscription: async () => (endpoint === null ? null : { endpoint, unsubscribe }),
    },
    unregister: vi.fn(async () => true),
  } satisfies RegistrationLike
  return { reg, unsubscribe }
}

function setup(options: {
  registrations: RegistrationLike[]
  permission?: NotificationPermission
  enable?: 'on' | 'off'
  stored?: Record<string, string>
}) {
  const stored = new Map(Object.entries(options.stored ?? {}))
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  }
  const deleted: unknown[] = []
  const http = {
    delete: vi.fn(async (_url: string, init?: { json?: unknown }) => {
      deleted.push(init?.json)
      return { status: 204, ok: true, body: null }
    }),
  } as unknown as HttpLike
  const enable = vi.fn(async () => options.enable ?? 'on')
  const retirement = makeRootWorkerRetirement({
    env: {
      registrations: async () => options.registrations,
      permission: () => options.permission ?? 'granted',
      storage,
    },
    http,
    push: { enable },
  })
  return { retirement, stored, deleted, enable }
}

describe('makeRootWorkerRetirement', () => {
  it('drops the old subscription, unregisters the root worker and subscribes under the board', async () => {
    const root = registration('/', OLD_ENDPOINT)
    const board = registration('/board/', null)
    const { retirement, deleted, enable, stored } = setup({
      registrations: [root.reg, board.reg],
    })

    expect(await retirement.retire()).toBe(true)
    expect(root.unsubscribe).toHaveBeenCalled()
    expect(root.reg.unregister).toHaveBeenCalled()
    expect(board.reg.unregister).not.toHaveBeenCalled()
    expect(deleted).toEqual([{ endpoint: OLD_ENDPOINT }])

    await retirement.restorePush()
    expect(enable).toHaveBeenCalledOnce()
    expect(stored.size).toBe(0)
  })

  it('leaves a device with only the board worker alone', async () => {
    const board = registration('/board/', 'https://fcm.googleapis.com/fcm/send/board')
    const { retirement, deleted, enable } = setup({ registrations: [board.reg] })

    expect(await retirement.retire()).toBe(false)
    await retirement.restorePush()
    expect(board.reg.unregister).not.toHaveBeenCalled()
    expect(deleted).toEqual([])
    expect(enable).not.toHaveBeenCalled()
  })

  it('does not subscribe a device that never had push', async () => {
    const root = registration('/', null)
    const { retirement, enable } = setup({ registrations: [root.reg] })

    expect(await retirement.retire()).toBe(true)
    await retirement.restorePush()
    expect(root.reg.unregister).toHaveBeenCalled()
    expect(enable).not.toHaveBeenCalled()
  })

  it('retires once per page, however many callers ask', async () => {
    const root = registration('/', OLD_ENDPOINT)
    const { retirement } = setup({ registrations: [root.reg] })

    await Promise.all([retirement.retire(), retirement.retire()])
    expect(root.reg.unregister).toHaveBeenCalledOnce()
  })

  it('remembers an unfinished resubscription across a reload and finishes it', async () => {
    const { retirement, enable, stored } = setup({
      registrations: [],
      stored: { 'push.resubscribe-after-root-worker': '1' },
    })

    await retirement.restorePush()
    expect(enable).toHaveBeenCalledOnce()
    expect(stored.size).toBe(0)
  })

  it('keeps the resubscription pending while it fails', async () => {
    const root = registration('/', OLD_ENDPOINT)
    const { retirement, stored } = setup({ registrations: [root.reg], enable: 'off' })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    await retirement.retire()
    await retirement.restorePush()
    expect(stored.get('push.resubscribe-after-root-worker')).toBe('1')
  })

  it('gives up the resubscription when notifications are no longer allowed', async () => {
    const root = registration('/', OLD_ENDPOINT)
    const { retirement, enable, stored } = setup({
      registrations: [root.reg],
      permission: 'denied',
    })

    await retirement.retire()
    await retirement.restorePush()
    expect(enable).not.toHaveBeenCalled()
    expect(stored.size).toBe(0)
  })
})
