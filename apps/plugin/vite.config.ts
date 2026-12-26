import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const src = fileURLToPath(new URL('./src', import.meta.url))

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': src } },
  worker: { rolldownOptions: { output: { entryFileNames: 'avif-worker.js' } } },
  build: {
    lib: {
      entry: 'src/index.ts',
      formats: ['cjs'],
      fileName: () => 'index.js',
    },
    rolldownOptions: {
      external: ['siyuan'],
      output: { exports: 'default' },
    },
  },
  // SiYuan evaluates the bundle in a renderer without a guaranteed Node global.
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
    __PLUGIN_VERSION__: JSON.stringify(JSON.parse(readFileSync(new URL('./public/plugin.json', import.meta.url), 'utf8')).version),
  },
})
