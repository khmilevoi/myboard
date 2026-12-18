// Bundles the CLI into one self-contained ESM file: no runtime dependencies, `@shared/*` resolved
// through tsconfig `paths`. The banner gives bundled CommonJS code a working `require`.
import path from 'node:path'

import { build } from 'esbuild'

const root = path.resolve(import.meta.dirname, '..')

await build({
  absWorkingDir: root,
  entryPoints: ['src/main.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: 'dist/myboard.mjs',
  tsconfig: 'tsconfig.json',
  banner: {
    js: '#!/usr/bin/env node\nimport { createRequire as __mbCreateRequire } from "node:module"; const require = __mbCreateRequire(import.meta.url);',
  },
  logLevel: 'warning',
})
