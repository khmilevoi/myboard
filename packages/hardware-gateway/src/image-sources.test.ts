import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

// The image runs the gateway from source through tsx, so every `@modules/*` directory that runtime
// code imports must be copied by the Dockerfile and shipped by the README's `git archive` line.
// Missing one only shows up on the Pi, as ERR_MODULE_NOT_FOUND at start.
const packageDir = path.resolve(import.meta.dirname, '..')

async function runtimeSources(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) return entry.name === 'testing' ? [] : runtimeSources(full)
      return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [full] : []
    }),
  )
  return nested.flat()
}

async function importedModuleDirs(): Promise<string[]> {
  const dirs = new Set<string>()
  for (const file of await runtimeSources(path.join(packageDir, 'src'))) {
    const text = await fs.readFile(file, 'utf8')
    for (const match of text.matchAll(/from '@modules\/([^']+)\/[^/']+'/g)) {
      dirs.add(`packages/modules/${match[1]}`)
    }
  }
  return [...dirs].sort()
}

describe('gateway image sources', () => {
  it('copies and ships every @modules directory the runtime imports', async () => {
    const dirs = await importedModuleDirs()
    const dockerfile = await fs.readFile(path.join(packageDir, 'Dockerfile'), 'utf8')
    const readme = await fs.readFile(path.join(packageDir, 'README.md'), 'utf8')
    for (const dir of dirs) {
      expect(dockerfile, dir).toContain(`COPY ${dir} ./${dir}`)
      expect(readme, dir).toMatch(new RegExp(`git archive[^\\n]*\\n[^\\n]*${dir}`))
    }
  })
})
