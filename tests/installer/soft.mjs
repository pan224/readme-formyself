/**
 * An update without the installer, from beginning to end with a packaged app: `node tests/installer/soft.mjs <folder of
 * the build>`. A copy of it is given a program that says it is version 99.0.0, must come back as that, and work.
 */
import assert from 'node:assert/strict'
import { createPackage, extractAll } from '@electron/asar'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pack, read, runtimeOf } from '../../build/soft.mjs'

const from = join(resolve(process.argv[2]), 'win-unpacked')
const home = mkdtempSync(join(tmpdir(), 'cinnabar-soft-'))
// Links are enough for what stays as it is, and quicker.
const copy = join(home, '我的程序')
mkdirSync(join(copy, 'locales'), { recursive: true })
for (const f of readdirSync(from, { withFileTypes: true })) if (f.isFile()) cpLink(f.name)
for (const f of readdirSync(join(from, 'locales'))) cpLink(join('locales', f))
function cpLink(f) { try { linkSync(join(from, f), join(copy, f)) } catch { cpSync(join(from, f), join(copy, f)) } }
const resources = join(copy, 'resources')
cpSync(join(from, 'resources'), resources, { recursive: true })

extractAll(join(resources, 'app.asar'), join(home, 'program'))
const about = join(home, 'program/package.json')
writeFileSync(about, JSON.stringify({ ...JSON.parse(readFileSync(about, 'utf8')), version: '99.0.0' }))
await createPackage(join(home, 'program'), join(home, 'app.asar'))
const files = read(resources)
const now = files.at(-1)[1]
files.at(-1)[1] = readFileSync(join(home, 'app.asar'))
const small = pack(files)
const sha = createHash('sha512').update(small).digest('base64')
const yml = `version: 99.0.0\nfiles:\n  - url: x\n    size: 9\npath: Cinnabar-Setup-99.0.0.exe\nsha512: ${sha}\nsoftPath: Cinnabar-Update-99.0.0.br\nsoftSha512: ${sha}\nsoftSize: ${small.length}\nsoftRuntime: ${runtimeOf(now)}\n`
const server = createServer((req, res) => { const body = req.url === '/latest.yml' ? yml : small; res.setHeader('content-length', body.length); res.end(body) })
server.unref()
await new Promise((r) => server.listen(0, '127.0.0.1', r))

process.env.CINNABAR_EXE = join(copy, 'Cinnabar.exe')
const { start } = await import('../e2e/harness.mjs')
const processes = () => JSON.parse(spawnSync('powershell', ['-NoProfile', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ConvertTo-Json @(Get-CimInstance Win32_Process -Filter "Name='Cinnabar.exe'" | Select-Object ProcessId, ExecutablePath, CommandLine, @{n='Title';e={(Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue).MainWindowTitle}})`], { encoding: 'utf8', windowsHide: true }).stdout || '[]').filter((p) => p.ExecutablePath?.startsWith(copy) && !/--type=/.test(p.CommandLine))
let code = 1
try {
  const t = await start({ open: '文档.md', files: { '文档.md': '# 正文\n' }, env: { CINNABAR_UPDATE_FROM: `http://127.0.0.1:${server.address().port}`, CINNABAR_UPDATE_INTO: resources } })
  const says = (text) => t.page.waitForFunction((x) => { const c = document.getElementById('update-card'); return !c.hidden && c.innerText.includes(x) }, text, { timeout: 8000 })
  await says('有新版本 99.0.0')
  await t.page.locator('#update-card button', { hasText: '下载' }).click()
  await says('99.0.0 已下载好')
  const gone = new Promise((r) => t.app.process().once('exit', r))
  const began = Date.now()
  await t.page.locator('#update-card button', { hasText: '现在重启' }).click()
  await gone
  let back
  for (let i = 0; i < 60 && !(back = processes().find((p) => p.Title)); i++) await new Promise((r) => setTimeout(r, 100))
  const took = Date.now() - began
  assert.ok(back, 'the app did not come back')
  assert.match(back.Title, /^文档\.md/)
  assert.match(back.CommandLine, / --updated/)
  spawnSync('taskkill', ['/PID', String(back.ProcessId), '/T', '/F'])
  await new Promise((r) => setTimeout(r, 500))
  assert.ok(!existsSync(join(resources, 'new')))
  const again = await start({ reuse: { dir: t.dir }, settings: null, open: '文档.md' })
  assert.equal(await again.app.evaluate(({ app }) => app.getVersion()), '99.0.0')
  assert.equal(await again.text(), '# 正文\n')
  await again.close()
  code = 0
  console.log(`  ok    soft update › ${(small.length / 1048576).toFixed(1)} MB; back with its document at most ${(took / 1000).toFixed(1)} s after the click`)
} catch (e) { console.log(`  FAIL  soft update › ${e.stack}`) } finally {
  for (const p of processes()) spawnSync('taskkill', ['/PID', String(p.ProcessId), '/T', '/F'])
  await new Promise((r) => setTimeout(r, 300))
  rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
process.exit(code)
