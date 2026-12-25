/**
 * Makes the parts of the skill `skills/cinnabar-markdown` that come from the editor: the checker, out of its own
 * parser, as one file that needs nothing but Node, and the reference of the help menu. `npm run skill` after changing
 * either. The app holds the result and puts it into the folders of AI programs (src/main/skill.ts).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'vite'

const root = resolve(import.meta.dirname, '..')
const skill = join(root, 'skills/cinnabar-markdown')

export const reference = () => readFileSync(join(root, 'src/renderer/reference.md'), 'utf8')
export async function checker() {
  const { output } = await build({
    root, configFile: false, logLevel: 'error', publicDir: false,
    ssr: { noExternal: true, target: 'node' },
    build: { ssr: join(root, 'src/check/main.ts'), write: false, minify: true, target: 'node20', rollupOptions: { output: { format: 'es', codeSplitting: false } } }
  })
  if (output.length !== 1) throw new Error('more than one file: ' + output.map((x) => x.fileName))
  return `#!/usr/bin/env node\n// Made by build/skill.mjs from src/check; do not edit. Contains KaTeX, JSON5, markdown-it, markdown-it-emoji and ProseMirror (all MIT).\n${output[0].code.trimEnd()}\n`
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  for (const d of ['scripts', 'references']) mkdirSync(join(skill, d), { recursive: true })
  const code = await checker()
  writeFileSync(join(skill, 'scripts/check.mjs'), code)
  writeFileSync(join(skill, 'references/syntax.md'), reference())
  console.log(`check.mjs: ${(code.length / 1024).toFixed(0)} KB`)
}
