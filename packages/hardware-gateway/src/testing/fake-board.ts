import http from 'node:http'
import type { AddressInfo } from 'node:net'

import {
  GatewayEventsBodySchema,
  GatewayReadingsBodySchema,
  GatewayRegisterBodySchema,
  type GatewayCommand,
  type GatewayEvent,
  type GatewayReading,
} from '@shared/hardware/gateway-protocol'

const BASE = '/api/hardware/gateway'
const GATEWAY_ID = 'gateway-1'

export type FakeBoard = {
  url: string
  /** The one registration code this board accepts, once (like the real board). */
  code: string
  events: GatewayEvent[]
  readings: GatewayReading[]
  /** How many registrations succeeded. */
  registrations: number
  /** How many `POST readings` were answered 503 while down. */
  readings503: number
  /** How many streams were opened (answered with `ready`). */
  streamOpens: number
  send(command: GatewayCommand): void
  /** Every token issued so far answers 401 afterwards. */
  revoke(): void
  /** Only `POST readings` answers 401 afterwards; streams and events keep working. */
  revokeReadingsOnly(): void
  /** Ends the open stream(s) from the server side. */
  dropStream(): void
  /** While down, `POST readings` answers 503. */
  setReadingsDown(down: boolean): void
  waitFor(predicate: () => boolean, timeoutMs?: number): Promise<void>
  close(): Promise<void>
}

function readBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        resolve(undefined)
      }
    })
    req.on('error', () => resolve(undefined))
  })
}

export async function startFakeBoard(): Promise<FakeBoard> {
  const code = 'fake-board-code'
  const tokens = new Set<string>()
  const storedRefs = new Set<string>()
  const streams = new Set<http.ServerResponse>()
  const backlog: GatewayCommand[] = []
  let readingsDown = false
  let readingsRevoked = false
  let codeUsed = false
  let tokenSeq = 0

  const board: FakeBoard = {
    url: '',
    code,
    events: [],
    readings: [],
    registrations: 0,
    readings503: 0,
    streamOpens: 0,
    send(command) {
      if (streams.size === 0) {
        backlog.push(command)
        return
      }
      for (const res of streams) res.write(`event: command\ndata: ${JSON.stringify(command)}\n\n`)
    },
    revoke() {
      tokens.clear()
      for (const res of streams) res.end()
      streams.clear()
    },
    revokeReadingsOnly() {
      readingsRevoked = true
    },
    dropStream() {
      for (const res of streams) res.destroy()
      streams.clear()
    },
    setReadingsDown(down) {
      readingsDown = down
    },
    async waitFor(predicate, timeoutMs = 5000) {
      const deadline = Date.now() + timeoutMs
      while (!predicate()) {
        if (Date.now() > deadline) throw new Error('fake board: waitFor timed out')
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
    },
    close: async () => undefined,
  }

  const authorized = (req: http.IncomingMessage) => {
    const header = req.headers.authorization ?? ''
    return header.startsWith('Bearer ') && tokens.has(header.slice('Bearer '.length))
  }

  const server = http.createServer(async (req, res) => {
    const reply = (status: number, body?: unknown) => {
      if (body === undefined) {
        res.writeHead(status).end()
        return
      }
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    }
    const route = `${req.method} ${req.url}`

    if (route === `POST ${BASE}/register`) {
      const parsed = GatewayRegisterBodySchema.safeParse(await readBody(req))
      if (!parsed.success || codeUsed || parsed.data.code !== code) {
        return reply(400, { error: 'gateway_code_invalid' })
      }
      codeUsed = true
      const token = `token-${(tokenSeq += 1)}`
      tokens.add(token)
      board.registrations += 1
      return reply(201, { gatewayId: GATEWAY_ID, token })
    }

    if (!authorized(req)) {
      req.resume()
      return reply(401)
    }

    if (route === `GET ${BASE}/stream`) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      res.write(`event: ready\ndata: ${JSON.stringify({ gatewayId: GATEWAY_ID })}\n\n`)
      streams.add(res)
      board.streamOpens += 1
      res.on('close', () => streams.delete(res))
      for (const command of backlog.splice(0)) board.send(command)
      return
    }

    if (route === `POST ${BASE}/events`) {
      const parsed = GatewayEventsBodySchema.safeParse(await readBody(req))
      if (!parsed.success) return reply(422)
      board.events.push(...parsed.data.events)
      return reply(204)
    }

    if (route === `POST ${BASE}/readings`) {
      if (readingsRevoked) {
        req.resume()
        return reply(401)
      }
      const parsed = GatewayReadingsBodySchema.safeParse(await readBody(req))
      if (!parsed.success) return reply(422)
      if (readingsDown) {
        board.readings503 += 1
        return reply(503)
      }
      const results = parsed.data.readings.map((reading) => {
        if (storedRefs.has(reading.ref)) return { ref: reading.ref, status: 'duplicate' }
        storedRefs.add(reading.ref)
        board.readings.push(reading)
        return { ref: reading.ref, status: 'stored' }
      })
      return reply(200, { results })
    }

    return reply(404)
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  board.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  board.close = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  return board
}
