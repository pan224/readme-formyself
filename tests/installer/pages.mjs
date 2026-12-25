/**
 * That an update shows its progress and nothing to click, and brings the app back only if asked: `node
 * tests/installer/pages.mjs`. Installs nothing. Needs the NSIS that electron-builder has downloaded (after `npm run dist`).
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, globSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const cache = join(process.env.LOCALAPPDATA, 'electron-builder/Cache')
const newest = (what) => { const all = existsSync(cache) ? globSync(what, { cwd: cache }).sort() : []; return all.length ? join(cache, all.at(-1)) : null }
const makensis = newest('**/makensis.exe')
const plugin = newest('**/x86-unicode/StdUtils.dll')
if (!makensis || !plugin) { console.log('  FAIL  installer › NSIS not found: run "npm run dist" first'); process.exit(1) }

/** `idle`: nothing goes on waiting for it when all else is done. */
const wait = (ms, idle) => new Promise((r) => { const t = setTimeout(r, ms); if (idle) t.unref() })
let failed = 0
const home = mkdtempSync(join(tmpdir(), 'cinnabar-pages-'))
const exe = join(home, 'pages.exe')
/** Runs it with a folder of its own; `ended` is whether it did so by itself. */
async function run(...args) {
  const dir = mkdtempSync(join(home, 'run-'))
  writeFileSync(join(dir, 'app.cmd'), '@echo started %*> "%~dp0started.txt"\r\n')
  // NSIS begins with a folder below TEMP, and of several that start at the same moment two can choose the same name.
  const temp = join(dir, 'temp')
  mkdirSync(temp)
  const p = spawn(exe, args, { env: { ...process.env, CINNABAR_OUT: dir, TEMP: temp, TMP: temp } })
  const ended = await Promise.race([new Promise((r) => p.once('exit', () => r(true))), wait(args.length ? 15_000 : 2500, true).then(() => false)])
  if (!ended) p.kill()
  const note = join(dir, 'started.txt')
  // Windows starts the app on its own time.
  for (let i = 0; i < 30 && !existsSync(note); i++) await wait(100)
  return { ended, installed: readdirSync(dir).filter((f) => f.startsWith('installed')), started: existsSync(note) ? readFileSync(note, 'utf8').trim() : null }
}
const made = spawnSync(makensis, ['-INPUTCHARSET', 'UTF8', '-V2', `-DROOT=${root}`, `-DOUT=${exe}`, `-DTEMPLATES=${join(root, 'node_modules/app-builder-lib/templates/nsis')}`, `-DPLUGINS=${dirname(plugin)}`, join(root, 'tests/installer/pages.nsi')], { encoding: 'utf8', windowsHide: true })
if (made.status) { console.log(`  FAIL  installer › ${made.stdout}${made.stderr}`); process.exit(1) }
const step = async (label, args, expected) => { try { assert.deepEqual(await run(...args), expected); console.log(`  ok    installer › ${label}`) } catch (e) { failed++; console.log(`  FAIL  installer › ${label}\n        ${e.message}`) } }
// Side by side.
await Promise.all([
  step('an update needs no click and brings the app back', ['--updated', '--force-run'], { ended: true, installed: ['installed-CurrentUser'], started: 'started --updated' }),
  step('one made while quitting does not', ['--updated'], { ended: true, installed: ['installed-CurrentUser'], started: null }),
  step('a first installation asks', [], { ended: false, installed: [], started: null })
])
await wait(200)
rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
process.exitCode = failed ? 1 : 0
