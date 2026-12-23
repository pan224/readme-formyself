/** Updating, against a server on this computer. The installer that gets started is replaced by a note of the call. */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, start } from './harness.mjs'

const installer = Buffer.alloc(3_000_000, 'cinnabar')
const sha = (b) => createHash('sha512').update(b).digest('base64')
let release = { version: '99.0.0', file: 'S.exe', sha512: sha(installer) }
let served = installer
const asked = []
const server = createServer((req, res) => {
  asked.push(req.url)
  if (req.url === '/latest.yml' && release) res.end(`version: ${release.version}\nfiles:\n  - url: x\npath: ${release.file}\nsha512: ${release.sha512}\n`)
  else if (release && req.url === '/' + release.file) { res.setHeader('content-length', served.length); res.end(served) } else { res.statusCode = 404; res.end() }
})
server.unref()
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const until = async (fn, what, ms = 6000) => { const end = Date.now() + ms; for (;;) { const x = await fn(); if (x) return x; if (Date.now() > end) throw new Error('timed out: ' + what); await new Promise((r) => setTimeout(r, 40)) } }
const leftovers = () => readdirSync(tmpdir()).filter((f) => f.startsWith('cinnabar-update-'))
const before = new Set(leftovers())

const env = { CINNABAR_UPDATE_FROM: `http://127.0.0.1:${server.address().port}` }
// Whoever does not want it is not looked after.
const quiet = await start({ env, settings: { checkUpdates: false } })
await quiet.page.waitForTimeout(1200)
const unasked = asked.length
await quiet.close()
const t = await start({ open: 'a.md', files: { 'a.md': 'x\n' }, env })
const note = join(t.dir, 'started.json')
await t.app.evaluate((_e, path) => {
  const cp = process.getBuiltinModule('node:child_process')
  cp.spawn = (...call) => { process.getBuiltinModule('node:fs').writeFileSync(path, JSON.stringify(call)); return { unref() {} } }
  process.getBuiltinModule('node:module').syncBuiltinESMExports()
}, note)
/** Runs the command, answers its dialogs in turn, and returns what they said. */
const check = async (...answers) => {
  await t.app.evaluate(({ dialog }, r) => { globalThis.__said = []; dialog.showMessageBox = async (_w, o) => { globalThis.__said.push([(o ?? _w).message, (o ?? _w).detail].join(' ')); return { response: r.shift() ?? o.cancelId ?? 0, checkboxChecked: false } } }, answers)
  await t.cmd('checkUpdate')
  return until(() => t.app.evaluate((_e, k) => (globalThis.__said.length >= k ? globalThis.__said : null), Math.max(1, answers.length)), 'the dialogs')
}
const settle = () => t.page.waitForTimeout(150)
let failed = 0
const step = async (label, fn) => {
  try { await fn(); assert.deepEqual(t.errors.splice(0), []); console.log(`  ok    update › ${label}`) } catch (e) { failed++; t.errors.length = 0; console.log(`  FAIL  update › ${label}\n        ${String(e.message).split('\n').slice(0, 20).join('\n        ')}`) }
}

await step('a new version is mentioned, once a day at most, unless that is turned off', async () => {
  assert.equal(unasked, 0)
  await t.page.locator('.md-toast', { hasText: '99.0.0' }).waitFor()
  assert.match(readFileSync(join(t.profile, 'state.json'), 'utf8'), /"updateChecked": "20/)
  assert.deepEqual(asked, ['/latest.yml'])
  release = null
})
await step('says so when there is nothing', async () => {
  assert.match((await check())[0], /还没有发布过/)
  await settle()
  const now = await t.app.evaluate(({ app }) => app.getVersion())
  release = { version: now, file: 'S.exe', sha512: sha(installer) }
  assert.match((await check())[0], /已经是最新版本/)
  await settle()
})
await step('a declined update downloads nothing', async () => {
  release = { version: '99.0.0', file: 'Cinnabar-Setup-99.0.0.exe', sha512: sha(installer) }
  asked.length = 0
  assert.match((await check(2))[0], /有新版本 99\.0\.0/)
  await settle()
  assert.deepEqual(asked, ['/latest.yml'])
})
await step('a changed installer is thrown away', async () => {
  served = Buffer.from(installer); served[1000] ^= 1
  const said = await check(0, 1)
  assert.match(said[1], /检查更新失败.*不完整或被改动过/s)
  await settle()
  assert.deepEqual(leftovers().filter((f) => !before.has(f)), [])
  served = installer
})
await step('a server that sends rubbish does no harm', async () => {
  const good = release
  release = { ...good, file: '../evil.exe' }
  assert.match((await check(1))[0], /格式不对/)
  release = good
  await settle()
})
await step('unsaved text is asked about before the installer starts', async () => {
  await t.type('没保存')
  // Download, "close and install", then cancel closing.
  await check(0, 0, 2)
  await settle()
  assert.equal(await t.page.evaluate(() => window.__app.dirty), true)
  assert.equal(existsSync(note), false)
})
await step('the installer starts when the app has ended', async () => {
  const gone = new Promise((r) => t.app.process().once('exit', r))
  // Already downloaded: "close and install", then do not save.
  await t.app.evaluate(({ dialog }) => { dialog.showMessageBox = async (_w, o) => ({ response: /安装/.test((o ?? _w).message) ? 0 : 1, checkboxChecked: false }) })
  asked.length = 0
  await t.cmd('checkUpdate')
  assert.ok(await Promise.race([gone.then(() => true), new Promise((r) => setTimeout(r, 8000, false))]), 'the app did not end')
  assert.deepEqual(asked, [])
  const [path, args] = JSON.parse(readFileSync(note, 'utf8'))
  assert.match(path, /cinnabar-update-[^\\]+\\Cinnabar-Setup-99\.0\.0\.exe$/)
  assert.deepEqual(readFileSync(path), installer)
  assert.deepEqual(args, ['--updated', '--force-run'])
})
await t.close()
const { rmSync } = await import('node:fs')
for (const f of leftovers()) if (!before.has(f)) rmSync(join(tmpdir(), f), { recursive: true, force: true })
process.exitCode = failed ? 1 : 0
