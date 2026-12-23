import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'

const root = import.meta.dirname

export default defineConfig({
  main: {
    build: { rollupOptions: { input: { index: resolve(root, 'src/main/index.ts') } } }
  },
  preload: {
    build: {
      rollupOptions: {
        input: { index: resolve(root, 'src/preload/index.ts') },
        // Sandboxed preload scripts must be CommonJS.
        output: { format: 'cjs', entryFileNames: '[name].cjs' }
      }
    }
  },
  renderer: {
    root: resolve(root, 'src/renderer'),
    build: {
      chunkSizeWarningLimit: 4000,
      rollupOptions: {
        input: {
          index: resolve(root, 'src/renderer/index.html'),
          prefs: resolve(root, 'src/renderer/prefs.html')
        }
      }
    }
  }
})
