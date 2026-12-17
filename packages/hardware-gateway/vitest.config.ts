import path from 'node:path'

import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@shared': path.resolve(import.meta.dirname, '../shared'),
      '@modules': path.resolve(import.meta.dirname, '../modules'),
    },
  },
  test: {
    name: 'hardware-gateway',
    environment: 'node',
  },
})
