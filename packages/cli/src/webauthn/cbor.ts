/**
 * The minimal CBOR (RFC 8949) encoder a software authenticator needs to build a COSE key and a
 * `none` attestation object: integers up to 32-bit arguments, text, bytes, arrays and maps.
 * Map entries are written in insertion order, which is the order WebAuthn's examples use and the
 * order the server's decoder accepts.
 */
export type CborValue = number | string | Uint8Array | CborValue[] | Map<number | string, CborValue>

const MAJOR_UNSIGNED = 0
const MAJOR_NEGATIVE = 1
const MAJOR_BYTES = 2
const MAJOR_TEXT = 3
const MAJOR_ARRAY = 4
const MAJOR_MAP = 5

const textEncoder = new TextEncoder()

function head(major: number, argument: number): number[] {
  const type = major << 5
  if (argument < 24) return [type | argument]
  if (argument <= 0xff) return [type | 24, argument]
  if (argument <= 0xffff) return [type | 25, argument >>> 8, argument & 0xff]
  return [
    type | 26,
    (argument >>> 24) & 0xff,
    (argument >>> 16) & 0xff,
    (argument >>> 8) & 0xff,
    argument & 0xff,
  ]
}

function encodeInto(value: CborValue, out: number[]): void {
  if (typeof value === 'number') {
    // Only integers within a 32-bit argument are needed (COSE labels, algorithm ids, key types).
    if (value >= 0) {
      out.push(...head(MAJOR_UNSIGNED, value))
      return
    }
    out.push(...head(MAJOR_NEGATIVE, -1 - value))
    return
  }
  if (typeof value === 'string') {
    const bytes = textEncoder.encode(value)
    out.push(...head(MAJOR_TEXT, bytes.length), ...bytes)
    return
  }
  if (value instanceof Uint8Array) {
    out.push(...head(MAJOR_BYTES, value.length), ...value)
    return
  }
  if (Array.isArray(value)) {
    out.push(...head(MAJOR_ARRAY, value.length))
    for (const item of value) encodeInto(item, out)
    return
  }
  out.push(...head(MAJOR_MAP, value.size))
  for (const [key, item] of value) {
    encodeInto(key, out)
    encodeInto(item, out)
  }
}

export function encodeCbor(value: CborValue): Uint8Array {
  const out: number[] = []
  encodeInto(value, out)
  return Uint8Array.from(out)
}
