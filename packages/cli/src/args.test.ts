import { describe, expect, it } from 'vitest'

import { parseCliArgs } from './args'
import { UsageError } from './errors'

function parsed(argv: string[]) {
  const result = parseCliArgs(argv)
  if (result instanceof Error) throw result
  return result
}

function usageError(argv: string[]) {
  const result = parseCliArgs(argv)
  expect(result).toBeInstanceOf(UsageError)
  if (!(result instanceof UsageError)) throw new Error('expected a usage error')
  return result
}

describe('parseCliArgs', () => {
  it('reads help from no arguments, help, --help and -h', () => {
    expect(parsed([]).command).toEqual({ name: 'help' })
    expect(parsed(['help']).command).toEqual({ name: 'help' })
    expect(parsed(['--help']).command).toEqual({ name: 'help' })
    expect(parsed(['status', '-h']).command).toEqual({ name: 'help' })
  })

  it('reads version from --version and version', () => {
    expect(parsed(['--version']).command).toEqual({ name: 'version' })
    expect(parsed(['version']).command).toEqual({ name: 'version' })
  })

  it('reads the argument-free commands', () => {
    expect(parsed(['status']).command).toEqual({ name: 'status' })
    expect(parsed(['boards']).command).toEqual({ name: 'boards' })
    expect(parsed(['widgets']).command).toEqual({ name: 'widgets' })
  })

  it('reads the global --board flag anywhere and defaults it to null', () => {
    expect(parsed(['status']).board).toBeNull()
    expect(parsed(['--board', 'dev', 'status']).board).toBe('dev')
    expect(parsed(['status', '--board=https://localhost:8080']).board).toBe(
      'https://localhost:8080',
    )
  })

  it('reads describe with and without a target and --json', () => {
    expect(parsed(['describe']).command).toEqual({ name: 'describe', target: null, json: false })
    expect(parsed(['describe', 'cats.listCats', '--json']).command).toEqual({
      name: 'describe',
      target: 'cats.listCats',
      json: true,
    })
  })

  it('splits a call target at the first dot', () => {
    expect(parsed(['call', 'cats.listCats']).command).toEqual({
      name: 'call',
      owner: 'cats',
      action: 'listCats',
      payload: { kind: 'none' },
      instance: null,
      force: null,
    })
    const command = parsed(['call', 'a.b.c']).command
    expect(command).toMatchObject({ owner: 'a', action: 'b.c' })
  })

  it('reads an inline, @file and stdin payload', () => {
    expect(parsed(['call', 'cats.feed', '{"catId":"x"}']).command).toMatchObject({
      payload: { kind: 'inline', text: '{"catId":"x"}' },
    })
    expect(parsed(['call', 'cats.feed', '@payload.json']).command).toMatchObject({
      payload: { kind: 'file', path: 'payload.json' },
    })
    expect(parsed(['call', 'cats.feed', '-']).command).toMatchObject({
      payload: { kind: 'stdin' },
    })
  })

  it('reads --instance, --module and --widget on call', () => {
    expect(parsed(['call', 'clock.tick', '--instance', 'i1']).command).toMatchObject({
      instance: 'i1',
      force: null,
    })
    expect(parsed(['call', 'cats.feed', '--module']).command).toMatchObject({ force: 'module' })
    expect(parsed(['call', 'cats.feed', '--widget']).command).toMatchObject({ force: 'widget' })
  })

  it('rejects --module together with --widget', () => {
    expect(usageError(['call', 'cats.feed', '--module', '--widget']).code).toBe(
      'conflicting_options',
    )
  })

  it('rejects a call target without an action', () => {
    expect(usageError(['call', 'cats']).code).toBe('invalid_target')
    expect(usageError(['call', '.feed']).code).toBe('invalid_target')
    expect(usageError(['call']).code).toBe('missing_argument')
  })

  it('reads board add and board rm', () => {
    expect(parsed(['board', 'add', 'clock']).command).toEqual({
      name: 'board-add',
      typeId: 'clock',
      boardId: null,
    })
    expect(parsed(['board', 'add', 'clock', '--board-id', 'b1']).command).toEqual({
      name: 'board-add',
      typeId: 'clock',
      boardId: 'b1',
    })
    expect(parsed(['board', 'rm', 'inst-1']).command).toEqual({
      name: 'board-rm',
      instanceId: 'inst-1',
    })
    expect(usageError(['board', 'move', 'x']).code).toBe('unknown_command')
  })

  it('reads the storage subcommands', () => {
    expect(parsed(['storage', 'get', 'root:boards']).command).toEqual({
      name: 'storage-get',
      key: 'root:boards',
    })
    expect(parsed(['storage', 'del', 'root:x']).command).toEqual({
      name: 'storage-del',
      key: 'root:x',
    })
    expect(parsed(['storage', 'set', 'root:x', '@value.json']).command).toEqual({
      name: 'storage-set',
      key: 'root:x',
      value: { kind: 'file', path: 'value.json' },
    })
    expect(parsed(['storage', 'ls', 'root:']).command).toEqual({
      name: 'storage-ls',
      prefix: 'root:',
    })
    expect(parsed(['storage', 'ls']).command).toEqual({ name: 'storage-ls', prefix: '' })
    expect(usageError(['storage', 'set', 'root:x']).code).toBe('missing_argument')
  })

  it('reads the three login modes', () => {
    expect(parsed(['login', '--code', 'ABCD-EFGH']).command).toEqual({
      name: 'login',
      mode: { kind: 'code', code: 'ABCD-EFGH' },
    })
    expect(parsed(['login', '--invite', 'https://x/activate?token=t']).command).toEqual({
      name: 'login',
      mode: { kind: 'invite', url: 'https://x/activate?token=t', accountName: null },
    })
    expect(
      parsed(['login', '--invite', 'https://x/activate?token=t', '--name', 'bot']).command,
    ).toEqual({
      name: 'login',
      mode: { kind: 'invite', url: 'https://x/activate?token=t', accountName: 'bot' },
    })
    expect(parsed(['login']).command).toEqual({ name: 'login', mode: { kind: 'credential' } })
  })

  it('rejects --code together with --invite', () => {
    expect(usageError(['login', '--code', 'A', '--invite', 'https://x']).code).toBe(
      'conflicting_options',
    )
  })

  it('reads skill install', () => {
    expect(parsed(['skill', 'install']).command).toEqual({ name: 'skill-install' })
  })

  it('rejects an unknown flag', () => {
    expect(usageError(['status', '--frobnicate']).code).toBe('invalid_arguments')
  })

  it('rejects a flag that does not belong to the command', () => {
    expect(usageError(['status', '--instance', 'x']).code).toBe('unexpected_option')
    expect(usageError(['login', '--code', 'A', '--name', 'bot']).code).toBe('unexpected_option')
  })

  it('rejects an unknown command and extra positionals', () => {
    expect(usageError(['frobnicate']).code).toBe('unknown_command')
    expect(usageError(['status', 'extra']).code).toBe('unexpected_argument')
  })
})
