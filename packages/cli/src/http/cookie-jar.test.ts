import { describe, expect, it } from 'vitest'

import { CookieJar } from './cookie-jar'

describe('CookieJar', () => {
  it('absorbs two cookies and joins them', () => {
    const jar = new CookieJar()
    jar.absorb(['a=1; Path=/', 'b=2; HttpOnly'])
    expect(jar.header()).toBe('a=1; b=2')
  })

  it('deletes on Max-Age=0', () => {
    const jar = new CookieJar({ mb_chal: 'x' })
    jar.absorb(['mb_chal=; Max-Age=0'])
    expect(jar.header()).toBeNull()
    expect(jar.changed).toBe(true)
  })

  it('deletes on a past Expires', () => {
    const jar = new CookieJar({ a: '1' })
    jar.absorb(['a=; Expires=Thu, 01 Jan 1970 00:00:00 GMT'])
    expect(jar.toJSON()).toEqual({})
  })

  it('keeps a __Host- cookie by name and ignores attributes', () => {
    const jar = new CookieJar()
    jar.absorb(['__Host-mb_session=abc; Path=/; Secure; HttpOnly'])
    expect(jar.header()).toBe('__Host-mb_session=abc')
  })

  it('flips changed only on a real change', () => {
    const jar = new CookieJar({ a: '1' })
    jar.absorb(['a=1; Path=/'])
    jar.absorb(['gone=; Max-Age=0'])
    expect(jar.changed).toBe(false)
    jar.absorb(['a=2'])
    expect(jar.changed).toBe(true)
  })
})
