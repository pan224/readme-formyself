/**
 * Updates of the program alone, against a server on this computer: files are really put in place, in a folder of the
 * test, and the app really comes back. tests/installer/soft.mjs does the same with a whole packaged app.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pack, runtimeOf } from '../../build/soft.mjs'
import { assert, root, start } from './harness.mjs'

const sha = (b) => createHash('sha512').update(b).digest('base64')
const installer = Buffer.alloc(3_000_000, 7)
const exe = process.env.CINNABAR_EXE
const runtime = runtimeOf(readFileSync(exe ? join(dirname(exe), 'resources/app.asar') : join(root, 'out/main/index.js')))
const asked = []
let yml = ''
let small = Buffer.alloc(0)
const server = createServer((req, res) => {
  asked.push(req.url)
  if (req.url === '/latest.yml') { res.end(yml); return }
  if (!req.url.endsWith('.br')) { res.statusCode = 404; res.end(); return }
  res.setHeader('content-length', small.length)
  res.end(small)
})
server.unref()
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const offer = (version, o = {}) => {
  small = pack([['themes/new.css', Buffer.from('/* new */')], ['app.asar', Buffer.from(`program ${version}`)]])
  const soft = { softPath: `Cinnabar-Update-${version}.br`, softSha512: sha(small), softSize: small.length, softRuntime: runtime, ...o }
  yml = `version: ${version}\nfiles:\n  - url: x\n    size: ${installer.length}\npath: Cinnabar-Setup-${version}.exe\nsha512: ${sha(installer)}\n` + Object.entries(soft).map(([k, v]) => `${k}: ${v}\n`).join('')
}

const home = mkdtempSync(join(tmpdir(), 'cinnabar-e2e-'))
const into = join(home, '程序/resources')
/** Where new programs lie ready. */
const laid = () => readdirSync(into).filter((f) => f.startsWith('new'))
const program = (f) => (existsSync(join(into, f)) ? readFileSync(join(into, f), 'utf8') : null)
mkdirSync(join(into, 'themes'), { recursive: true })
writeFileSync(join(into, 'app.asar'), 'program old')

let t
const begin = async (o = {}) => { t = await start({ open: 'a.md', files: { 'a.md': 'x\n', 'b.md': 'second\n' }, env: { CINNABAR_UPDATE_FROM: `http://127.0.0.1:${server.address().port}`, CINNABAR_UPDATE_INTO: into }, ...o }) }
const label = () => t.page.locator('.status-update').innerText()
const card = () => t.page.locator('#update-card').innerText()
const says = (text) => t.page.waitForFunction((x) => { const c = document.getElementById('update-card'); return !c.hidden && c.innerText.includes(x) }, text, { timeout: 8000 })
const press = (name) => t.page.locator('#update-card button', { hasText: name }).click()
const until = async (what, fn, ms = 10_000) => { for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) throw new Error('did not happen: ' + what); await new Promise((r) => setTimeout(r, 100)) } }
const processes = () => {
  const all = JSON.parse(spawnSync('powershell', ['-NoProfile', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ConvertTo-Json @(Get-CimInstance Win32_Process -Filter "Name='electron.exe' OR Name='Cinnabar.exe'" | Select-Object ProcessId, ParentProcessId, CommandLine)`], { encoding: 'utf8', windowsHide: true }).stdout || '[]')
  return { all, ours: all.filter((p) => p.CommandLine?.includes(t.profile)) }
}
/** Every window has a process of its own. */
const windows = () => processes().ours.filter((p) => p.CommandLine.includes('--type=renderer')).length
/** The app that comes back is not one of Playwright's: its child processes name the profile. Returns how many there are, and can end them. */
const returned = (end) => {
  const { all, ours } = processes()
  const mine = new Set(ours.map((p) => p.ParentProcessId))
  const found = all.filter((p) => mine.has(p.ProcessId) && / --updated\b/.test(p.CommandLine))
  if (end) for (const p of found) spawnSync('taskkill', ['/PID', String(p.ProcessId), '/T', '/F'])
  return found.length
}
let failed = 0
const step = async (name, fn) => {
  try { await fn(); assert.deepEqual(t.errors.splice(0), []); console.log(`  ok    restart › ${name}`) } catch (e) {
    failed++; t.errors.length = 0
    await t.shot(`FAIL-restart-${name.replace(/\W+/g, '_')}`).catch(() => {})
    console.log(`  FAIL  restart › ${name}\n        ${String(e.stack).split('\n').slice(0, 20).join('\n        ')}`)
  }
}

offer('99.2.0')
await begin()
await step('if only the program is new, that alone is downloaded', async () => {
  await says('有新版本 99.2.0')
  assert.match(await card(), /，只需下载 0\.0 MB/)
  asked.length = 0
  await press('下载')
  await says('99.2.0 已下载好')
  assert.equal(await label(), '重启后更新到 99.2.0')
  assert.ok(asked.length && asked.every((x) => x === '/Cinnabar-Update-99.2.0.br'), asked.join())
  assert.equal(program('app.asar'), 'program old')
})
await step('who goes on writing after all is left alone, and gets the new version when the app ends', async () => {
  await t.page.locator('#write').click()
  await t.type('y')
  await t.answer(2)
  await press('现在重启')
  await t.page.waitForTimeout(400)
  assert.equal(await t.page.evaluate(() => window.__app.dirty), true)
  await t.press('Control+s')
  await t.page.waitForFunction(() => !window.__app.dirty)
  const gone = new Promise((r) => t.app.process().once('exit', r))
  await t.page.evaluate(() => window.close())
  await gone
  await until('the new program', () => program('app.asar') === 'program 99.2.0')
  assert.equal(program('themes/new.css'), '/* new */')
  await until('tidying up', () => !laid().length)
  await new Promise((r) => setTimeout(r, 700))
  assert.equal(returned(true), 0)
})
await t.close()

offer('99.3.0')
await begin()
await step('a restart brings the new version, with the files that were open', async () => {
  await says('有新版本 99.3.0')
  await press('下载')
  await says('99.3.0 已下载好')
  const second = t.app.waitForEvent('window')
  await t.page.evaluate((p) => window.cinnabar.openPath(p, true), join(t.work, 'b.md'))
  await (await second).waitForFunction(() => window.__app?.name === 'b.md')
  const gone = new Promise((r) => t.app.process().once('exit', r))
  await press('现在重启')
  await gone
  const state = () => { try { return JSON.parse(readFileSync(join(t.profile, 'state.json'), 'utf8')) } catch { return { reopen: ['being written'] } } }
  await until('the app is back', () => program('app.asar') === 'program 99.3.0' && returned() === 1)
  await until('its files are open', () => !state().reopen.length && windows() === 2)
  assert.equal(returned(true), 1)
})
await t.close()

offer('99.3.5')
await begin()
await step('who cancels in one window keeps them all, and gets them all back later, also when somebody has tidied up', async () => {
  await says('有新版本 99.3.5')
  await press('下载')
  await says('99.3.5 已下载好')
  const second = t.app.waitForEvent('window')
  await t.page.evaluate((p) => window.cinnabar.openPath(p, true), join(t.work, 'b.md'))
  const other = await second
  await other.waitForFunction(() => window.__app?.name === 'b.md')
  await other.locator('#write').click()
  await other.keyboard.type('unsaved ')
  await t.answer(2)
  await t.page.evaluate(() => window.cinnabar.mainCommand('updateInstall'))
  await t.page.waitForTimeout(1200)
  assert.equal(await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 2)
  assert.equal(await other.evaluate(() => window.__app.dirty), true)
  for (const f of laid()) rmSync(join(into, f), { recursive: true })
  await t.answer(1)
  const gone = new Promise((r) => t.app.process().once('exit', r))
  await t.page.evaluate(() => window.cinnabar.mainCommand('updateInstall'))
  await gone
  const state = () => { try { return JSON.parse(readFileSync(join(t.profile, 'state.json'), 'utf8')) } catch { return { reopen: ['being written'] } } }
  await until('the app is back', () => program('app.asar') === 'program 99.3.5' && returned() === 1)
  await until('its files are open', () => !state().reopen.length && windows() === 2)
  assert.equal(returned(true), 1)
  assert.equal(readFileSync(join(t.work, 'b.md'), 'utf8'), 'second\n')
})
await t.close()

offer('99.4.0', { softRuntime: 'runtime-000000000000' })
await begin()
await step('the installer is offered if something around the program is new', async () => {
  await says('有新版本 99.4.0')
  assert.match(await card(), /，安装包 2\.9 MB/)
})
const { dir, profile } = t
await t.close({ keep: true })
offer('99.4.0')
mkdirSync(join(profile, 'update'), { recursive: true })
writeFileSync(join(profile, 'update/99.4.0-failed'), 'xx')
await begin({ reuse: { dir }, settings: null })
await step('and if the program could twice not be put in place', async () => {
  await says('有新版本 99.4.0')
  assert.match(await card(), /，安装包 2\.9 MB/)
})
await t.close()
rmSync(home, { recursive: true, force: true })
process.exitCode = failed ? 1 : 0
