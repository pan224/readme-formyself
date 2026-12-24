/** Runs every end-to-end suite (or those named on the command line) in parallel processes, as many as the computer can take. SHOW_TIMES=1 says how long each took. */
import { spawn } from 'node:child_process'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'

/** The slowest first, so that none of them is left over at the end. */
const all = ['update', 'safety', 'long', 'toolbox', 'saving', 'restart', 'folder', 'format', 'daily', 'strip', 'exchange', 'places', 'launch', 'modes', 'files', 'regress', 'switching', 'typing', 'images', 'chrome', 'windows', 'pictures', 'documents', 'smoke', 'images-monkey', 'monkey', 'recovery']
const picked = process.argv.slice(2).length ? process.argv.slice(2) : all
/** With all of them at once the computer is so busy that steps come too late which count on a moment. */
const lanes = Math.max(3, Math.floor(availableParallelism() * 0.75))
const waiting = [...picked]
const codes = []
const run = (name) => new Promise((done) => {
  const began = Date.now()
  const p = spawn(process.execPath, [join(import.meta.dirname, name + '.mjs')], { stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  p.stdout.on('data', (d) => { out += d })
  p.stderr.on('data', (d) => { out += d })
  const timer = setTimeout(() => { out += `  FAIL  ${name} timed out\n`; p.kill() }, 90_000)
  p.on('close', (code) => { clearTimeout(timer); process.stdout.write(out); if (process.env.SHOW_TIMES) console.log(`        ${name}: ${Date.now() - began} ms`); done(code ?? 1) })
})
await Promise.all(Array.from({ length: lanes }, async () => { while (waiting.length) codes.push(await run(waiting.shift())) }))
process.exit(codes.some(Boolean) ? 1 : 0)
