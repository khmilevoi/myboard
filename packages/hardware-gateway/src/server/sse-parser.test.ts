import { describe, expect, it } from 'vitest'

import { makeSseParser } from './sse-parser'

describe('sse parser', () => {
  it('parses event and data', () => {
    const p = makeSseParser()
    expect(p.push('event: ready\ndata: {"a":1}\n\n')).toEqual([{ event: 'ready', data: '{"a":1}' }])
    expect(p.push('event:x\ndata:y\n\n')).toEqual([{ event: 'x', data: 'y' }])
  })

  it('handles CRLF', () => {
    expect(makeSseParser().push('event: a\r\ndata: b\r\n\r\n')).toEqual([{ event: 'a', data: 'b' }])
  })

  it('joins multi-line data', () => {
    expect(makeSseParser().push('event: a\ndata: 1\ndata: 2\n\n')).toEqual([
      { event: 'a', data: '1\n2' },
    ])
  })

  it('drops ": ping" comment blocks', () => {
    expect(makeSseParser().push(': ping\n\nevent: a\ndata: b\n\n')).toEqual([
      { event: 'a', data: 'b' },
    ])
  })

  it('keeps a split frame across pushes', () => {
    const p = makeSseParser()
    expect(p.push('event: a\r')).toEqual([])
    expect(p.push('\ndata: b\r\n')).toEqual([])
    expect(p.push('\r\nevent: c')).toEqual([{ event: 'a', data: 'b' }])
    expect(p.push('\ndata: d\n\n')).toEqual([{ event: 'c', data: 'd' }])
  })
})
