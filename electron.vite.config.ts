import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'

const root = import.meta.dirname

/** Stands for all of an installation that is not in `resources`. As long as it stays the same, an update needs no installer. */
const runtime = createHash('sha256')
runtime.update(JSON.parse(readFileSync(resolve(root, 'node_modules/electron/package.json'), 'utf8')).version)
for (const f of ['electron-builder.yml', 'build/installer.nsh', 'build/icon.svg']) runtime.update(readFileSync(resolve(root, f), 'utf8').replaceAll('\r\n', '\n'))

export default defineConfig({
  main: {
    define: { __RUNTIME__: JSON.stringify('runtime-' + runtime.digest('hex').slice(0, 12)) },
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
