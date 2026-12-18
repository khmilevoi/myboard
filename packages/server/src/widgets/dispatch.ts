import type {
  WidgetServerContext,
  WidgetServerPushApi,
  WidgetViewer,
} from '@shared/widgets/contracts'
import { PublicWidgetError } from '@shared/widgets/public-error'

import type { BrowserAutomationClient } from '../browser/client'
import type { ValkeyOps } from '../storage/valkey'
import { createWidgetServerApi } from './api'
import {
  InvalidWidgetPayloadError,
  InvalidWidgetResultError,
  UnknownWidgetEventError,
  WidgetHandlerError,
  type PublicWidgetDispatchError,
} from './errors'
import { withPayloadIssues } from './payload-issues'
import { findWidgetServer, type WidgetServerRegistry } from './registry'

export type DispatchWidgetEventOptions = {
  registry: WidgetServerRegistry
  ops: ValkeyOps
  browserClient: BrowserAutomationClient
  typeId: string
  event: string
  instanceId: string
  payload: unknown
  ip: string | null
  viewer: WidgetViewer | null
  now: () => number
  push: WidgetServerPushApi
}

export type WidgetDispatchSuccess = { data: unknown }

export async function dispatchWidgetEvent(
  options: DispatchWidgetEventOptions,
): Promise<PublicWidgetDispatchError | WidgetDispatchSuccess> {
  const definition = findWidgetServer(options.registry, options.typeId)
  if (definition instanceof Error) return definition

  const schema = definition.schemas[options.event]
  const handler = definition.handlers[options.event]
  if (!Object.hasOwn(definition.schemas, options.event) || !schema) {
    return new UnknownWidgetEventError({ typeId: options.typeId, event: options.event })
  }
  if (!Object.hasOwn(definition.handlers, options.event) || !handler) {
    return new UnknownWidgetEventError({ typeId: options.typeId, event: options.event })
  }

  const payload = schema.payload.safeParse(options.payload)
  if (!payload.success) {
    const error = new InvalidWidgetPayloadError({
      typeId: options.typeId,
      event: options.event,
      cause: payload.error,
    })
    error.publicMessage = withPayloadIssues(error.publicMessage, payload.error)
    return error
  }

  const context: WidgetServerContext = {
    typeId: options.typeId,
    instanceId: options.instanceId,
    ip: options.ip,
    viewer: options.viewer,
    now: options.now,
    api: createWidgetServerApi({
      ops: options.ops,
      typeId: options.typeId,
      instanceId: options.instanceId,
      viewer: options.viewer,
      now: options.now,
      browserClient: options.browserClient,
      push: options.push,
    }),
  }

  const handlerResult = await Promise.resolve(handler(payload.data, context)).catch(
    (cause) =>
      new WidgetHandlerError({
        typeId: options.typeId,
        event: options.event,
        cause,
      }),
  )
  if (handlerResult instanceof WidgetHandlerError) return handlerResult
  if (handlerResult instanceof PublicWidgetError) return handlerResult
  if (handlerResult instanceof Error) {
    return new WidgetHandlerError({
      typeId: options.typeId,
      event: options.event,
      cause: handlerResult,
    })
  }

  const result = schema.result.safeParse(handlerResult)
  if (!result.success) {
    return new InvalidWidgetResultError({
      typeId: options.typeId,
      event: options.event,
      cause: result.error,
    })
  }

  return { data: result.data }
}
