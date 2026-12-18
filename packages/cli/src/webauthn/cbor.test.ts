import { describe, expect, it } from 'vitest'

import { encodeCbor, type CborValue } from './cbor'

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex')
}

describe('encodeCbor', () => {
  // RFC 8949 Appendix A
  const vectors: Array<[string, CborValue, string]> = [
    ['0', 0, '00'],
    ['23', 23, '17'],
    ['24', 24, '1818'],
    ['100', 100, '1864'],
    ['1000', 1000, '1903e8'],
    ['1000000', 1000000, '1a000f4240'],
    ['-1', -1, '20'],
    ['-100', -100, '3863'],
    ['-1000', -1000, '3903e7'],
    ['""', '', '60'],
    ['"a"', 'a', '6161'],
    ['"IETF"', 'IETF', '6449455446'],
    ["h'01020304'", new Uint8Array([1, 2, 3, 4]), '4401020304'],
    ['[1,2,3]', [1, 2, 3], '83010203'],
    [
      '{1:2,3:4}',
      new Map([
        [1, 2],
        [3, 4],
      ]),
      'a201020304',
    ],
  ]

  it.each(vectors)('encodes %s', (_label, value, expected) => {
    expect(hex(encodeCbor(value))).toBe(expected)
  })

  it('encodes the largest 32-bit argument', () => {
    expect(hex(encodeCbor(4294967295))).toBe('1affffffff')
    expect(hex(encodeCbor(-4294967296))).toBe('3affffffff')
  })

  it('encodes multi-byte UTF-8 text by byte length', () => {
    expect(hex(encodeCbor('\u00fc'))).toBe('62c3bc')
  })

  it('keeps map insertion order and nests values', () => {
    const value = new Map<number | string, CborValue>([
      ['fmt', 'none'],
      ['attStmt', new Map()],
    ])
    expect(hex(encodeCbor(value))).toBe('a263666d74646e6f6e656761747453746d74a0')
  })
})
