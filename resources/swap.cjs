/**
 * Puts a new version of the app in the place of the old one, once that has ended: Windows does not let anybody touch
 * `app.asar` while it runs. `src/main/update.ts` has laid the files ready beside it and starts this with the app's own
 * exe as Node: `Cinnabar.exe swap.cjs <job.json>`. The job says which process to wait for and what to do.
 */
process.noAsar = true
const { appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } = require('node:fs')
const { spawn, spawnSync } = require('node:child_process')
const { dirname, join } = require('node:path')

const job = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const runs = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }

/** Files are replaced one by one, each in a single step, and the program comes last: whatever happens, there is one that works. */
function swap() {
  const until = Date.now() + (job.patience ?? 10_000)
  while (runs(job.pid)) { if (Date.now() > until) throw new Error('the app has not ended'); pause(30) }
  job.files.forEach((path, i) => {
    const target = join(job.into, path)
    mkdirSync(dirname(target), { recursive: true })
    // A virus scanner or a second start of the app may hold it for a moment.
    for (;;) try { renameSync(join(job.from, String(i)), target); break } catch (e) { if (Date.now() > until) throw e; pause(100) }
  })
}

/** The list of apps in the Windows settings goes by what the installer wrote there. */
function register() {
  // The name electron-builder derives from the `appId`; tests/unit/release.test.ts checks it.
  const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\0cd90c81-ca82-5b42-8fa2-4b8c7778612f'
  const reg = (...args) => spawnSync('reg', args, { windowsHide: true }).status === 0
  if (!reg('query', key, '/v', 'DisplayVersion')) return
  reg('add', key, '/v', 'DisplayVersion', '/d', job.version, '/f')
  reg('add', key, '/v', 'DisplayName', '/d', `Cinnabar ${job.version}`, '/f')
}

let done = false
// Without a restart it was perhaps only that somebody has started the app again at once. It will be tried again when that ends.
try { swap(); done = true } catch { if (job.start) appendFileSync(job.failed, 'x') }

if (job.start) {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  spawn(job.start[0], job.start.slice(1), { detached: true, stdio: 'ignore', cwd: dirname(job.start[0]), env }).unref()
}
if (done) {
  // Themes that the new version no longer has.
  const kept = new Set(job.files.map((f) => join(job.into, f).toLowerCase()))
  try { for (const f of readdirSync(join(job.into, 'themes'))) if (!kept.has(join(job.into, 'themes', f).toLowerCase())) rmSync(join(job.into, 'themes', f), { recursive: true }) } catch { /* harmless */ }
  if (job.register) register()
}
try { rmSync(job.from, { recursive: true, force: true }) } catch { /* goes with the next update */ }
