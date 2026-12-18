import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { GATEWAY_ARCHIVE_PATHS, remoteInstallScript } from './deploy-hardware-gateway'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dockerfile = readFileSync(resolve(root, 'packages/hardware-gateway/Dockerfile'), 'utf8')
const rootPackage = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>
}

const copySources = [...dockerfile.matchAll(/^COPY (?!--from)(.+) \S+$/gm)].flatMap((match) =>
  (match[1] ?? '').split(/\s+/),
)

describe('deploy-hardware-gateway', () => {
  it('ships every path the gateway Dockerfile copies', () => {
    expect(copySources.length).toBeGreaterThan(0)
    for (const source of copySources) {
      const covered = GATEWAY_ARCHIVE_PATHS.some(
        (path) => source === path || source.startsWith(`${path}/`),
      )
      expect(covered, source).toBe(true)
    }
  })

  it('ships the gateway as part of the production deploy only', () => {
    expect(rootPackage.scripts.deploy).toBe('rpi deploy && pnpm run deploy:gateway')
    expect(rootPackage.scripts['deploy:dev']).not.toContain('deploy:gateway')
    expect(rootPackage.scripts['deploy:branch']).not.toContain('deploy:gateway')
  })

  it('builds before swapping the source, so a failed build keeps the running gateway', () => {
    const script = remoteInstallScript('0123456789abcdef0123456789abcdef01234567')
    expect(script.indexOf('build')).toBeLessThan(script.indexOf('mv src src.old'))
    expect(script).toContain('cp -p "$env_file" src.new/deploy/hardware-gateway/.env')
  })

  it('refuses anything but a full commit id', () => {
    expect(() => remoteInstallScript('main; rm -rf /')).toThrow()
  })
})
