/** Runs every end-to-end suite (or those named on the command line) in parallel processes. */
import { spawn } from 'node:child_process'
import { join } from 'node:path'

const all = ['smoke', 'typing', 'format', 'files', 'folder', 'images', 'images-monkey', 'pictures', 'toolbox', 'strip', 'exchange', 'regress', 'daily', 'modes', 'recovery', 'saving', 'documents', 'long', 'places', 'switching', 'windows', 'launch', 'update', 'restart', 'chrome', 'safety', 'monkey']
const picked = process.argv.slice(2).length ? process.argv.slice(2) : all
const codes = await Promise.all(picked.map((name) => new Promise((done) => {
  const p = spawn(process.execPath, [join(import.meta.dirname, name + '.mjs')], { stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  p.stdout.on('data', (d) => { out += d })
  p.stderr.on('data', (d) => { out += d })
  const timer = setTimeout(() => { out += `  FAIL  ${name} timed out\n`; p.kill() }, 90_000)
  p.on('close', (code) => { clearTimeout(timer); process.stdout.write(out); done(code ?? 1) })
})))
process.exit(codes.some(Boolean) ? 1 : 0)
