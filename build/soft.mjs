/**
 * Makes the small package for updates that leave Electron as it is: `node build/soft.mjs <folder of the build>`, after
 * electron-builder. It holds what is in `resources`, which is all that changes from version to version, and is noted in
 * `latest.yml` beside the installer. Form: Brotli over the length of a list, the list, and the files one after the other.
 */
import { createHash } from 'node:crypto'
import { globSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brotliCompressSync, constants } from 'node:zlib'

/** `files` are pairs of a path in `resources` and its content; the program must come last, see `resources/swap.cjs`. */
export function pack(files) {
  const list = Buffer.from(JSON.stringify(files.map(([path, data]) => ({ path, size: data.length }))))
  const head = Buffer.alloc(4)
  head.writeUInt32LE(list.length)
  const all = Buffer.concat([head, list, ...files.map(([, data]) => data)])
  return brotliCompressSync(all, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: all.length } })
}
/** What `electron.vite.config.ts` built into the program: only a copy with the same one can take the package. */
export function runtimeOf(program) {
  const found = new Set(program.toString('latin1').match(/runtime-[0-9a-f]{12}/g))
  if (found.size !== 1) throw new Error(`the program names ${found.size} runtimes`)
  return [...found][0]
}
export function read(resources) {
  const skip = new Set(['app.asar', 'app-update.yml', 'elevate.exe'])
  const paths = globSync('**/*', { cwd: resources, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(resources.length + 1).replaceAll('\\', '/')).filter((p) => !skip.has(p)).sort()
  return [...paths, 'app.asar'].map((p) => [p, readFileSync(join(resources, p))])
}

if (import.meta.main) {
  const dir = process.argv[2]
  const yml = readFileSync(join(dir, 'latest.yml'), 'utf8').replace(/^soft\w+:.*\r?\n/gm, '')
  const version = /^version: (.+)$/m.exec(yml)[1].trim()
  const files = read(join(dir, 'win-unpacked', 'resources'))
  const name = `Cinnabar-Update-${version}.br`
  for (const old of globSync('Cinnabar-Update-*.br', { cwd: dir })) rmSync(join(dir, old))
  const data = pack(files)
  writeFileSync(join(dir, name), data)
  writeFileSync(join(dir, 'latest.yml'), `${yml.trimEnd()}\nsoftPath: ${name}\nsoftSha512: ${createHash('sha512').update(data).digest('base64')}\nsoftSize: ${data.length}\nsoftRuntime: ${runtimeOf(files.at(-1)[1])}\n`)
  console.log(`${name}: ${files.length} files, ${(data.length / 1048576).toFixed(1)} MB`)
}
