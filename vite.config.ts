import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Allows Vitest to import Edge `_shared/*.ts` modules under Node without Deno.
      'jsr:@supabase/supabase-js@2.120.0': '@supabase/supabase-js',
    },
  },
  server: {
    host: true,
    port: 5173,
    allowedHosts: ['.e2b.app'],
  },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/edge/**/*.test.ts'],
    setupFiles: ['src/test/storage.ts'],
  },
})
