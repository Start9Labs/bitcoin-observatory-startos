import { defineConfig } from 'vite'

export default defineConfig({
  cacheDir: process.env.VITE_CACHE_DIR ?? 'node_modules/.vite',
  server: {
    host: '127.0.0.1',
    proxy: { '/api': process.env.OBS_API ?? 'http://127.0.0.1:8088' },
  },
})
