import path from 'node:path'

import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@shared': path.resolve(import.meta.dirname, '../shared'),
      '@widgets': path.resolve(import.meta.dirname, '../widgets'),
      '@modules': path.resolve(import.meta.dirname, '../modules'),
      '@cli': path.resolve(import.meta.dirname, '../cli/src'),
    },
  },
  test: {
    environment: 'node',
  },
})
