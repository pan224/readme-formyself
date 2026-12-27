/** Runs every end-to-end suite (or those named on the command line) in parallel processes, as many as the computer can take. SHOW_TIMES=1 says how long each took. */
import { spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'

/** The slowest first, so that none of them is left over at the end. `tabs 2/3` is the second third of a suite whose steps do not depend on each other. */
const all = ['update', 'tabs 1/3', 'tabs 2/3', 'tabs 3/3', 'links', 'history 1/3', 'history 2/3', 'history 3/3', 'safety', 'long', 'toolbox', 'saving', 'outside 1/2', 'outside 2/2', 'keeping 1/2', 'keeping 2/2', 'restart', 'folder', 'format', 'daily', 'strip', 'exchange', 'places', 'launch', 'modes', 'files', 'regress', 'switching', 'typing', 'strokes', 'staying', 'lasting', 'keyboard', 'meanwhile', 'looks', 'images', 'folders 1/2', 'folders 2/2', 'following 1/3', 'following 2/3', 'following 3/3', 'picked', 'chrome', 'windows', 'pictures', 'equations', 'things', 'proof', 'taking', 'captions', 'chapters', 'waves 1/2', 'waves 2/2', 'reader', 'mentions', 'figure-links', 'ends', 'margin', 'tabbar', 'seal', 'skills', 'documents', 'smoke', 'images-monkey', 'tabs-monkey', 'monkey', 'recovery']
// A suite that nobody has written down here would never run, and nobody would notice.
const known = new Set([...all.map((x) => x.split(' ')[0] + '.mjs'), 'gallery.mjs', 'readme.mjs'])
const missing = readdirSync(import.meta.dirname).filter((f) => f.endsWith('.mjs') && !known.has(f) && /from '\.\/harness\.mjs'/.test(readFileSync(join(import.meta.dirname, f), 'utf8')))
if (missing.length) { console.log(`  FAIL  not in the list of run.mjs: ${missing.join(', ')}`); process.exit(1) }
const picked = process.argv.slice(2).length ? process.argv.slice(2) : all
/** With all of them at once the computer is so busy that steps come too late which count on a moment. */
const lanes = Math.max(3, Math.floor(availableParallelism() * 0.75))
const waiting = [...picked]
const codes = []
const run = (name) => new Promise((done) => {
  const began = Date.now()
  const [suite, ...args] = name.split(' ')
  const p = spawn(process.execPath, [join(import.meta.dirname, suite + '.mjs'), ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  p.stdout.on('data', (d) => { out += d })
  p.stderr.on('data', (d) => { out += d })
  const timer = setTimeout(() => { out += `  FAIL  ${name} timed out\n`; p.kill() }, 90_000)
  p.on('close', (code) => { clearTimeout(timer); process.stdout.write(out); if (process.env.SHOW_TIMES) console.log(`        ${name}: ${Date.now() - began} ms`); done(code ?? 1) })
})
await Promise.all(Array.from({ length: lanes }, async () => { while (waiting.length) codes.push(await run(waiting.shift())) }))
process.exit(codes.some(Boolean) ? 1 : 0)
