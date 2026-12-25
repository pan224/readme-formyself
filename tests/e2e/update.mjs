/** Updating with the installer, against a server on this computer. What gets started is replaced by a note of the call. See restart.mjs for updates without it. */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { assert, start } from './harness.mjs'

const installer = Buffer.alloc(3_000_000)
for (let i = 0; i < installer.length; i += 4) installer.writeUInt32LE(i * 2654435761 % 4294967296, i)
const sha = (b) => createHash('sha512').update(b).digest('base64')
const next = { version: '99.0.0', file: 'Cinnabar-Setup-99.0.0.exe', sha512: sha(installer) }
/** What the server does; steps change it. */
let release = next
let served = installer
let slow = 0
let ranges = true
let breaks = 0
let wait = 0
let dead = 0
let fromMirror = 0
const asked = []
const server = createServer(async (req, res) => {
  asked.push(req.url + (req.headers.range ? ' ' + req.headers.range : ''))
  if (dead > 0) { dead--; req.socket.destroy(); return }
  if (req.url === '/latest.yml') {
    if (wait) await new Promise((r) => setTimeout(r, wait))
    if (!release) { res.statusCode = 404; res.end(); return }
    res.end(`version: ${release.version}\nfiles:\n  - url: x\n    sha512: ${release.sha512}\n    size: ${installer.length}\npath: ${release.file}\nsha512: ${release.sha512}\n`)
    return
  }
  // A mirror gets the whole address after its own.
  const [, mirror, name] = /^\/(?:(mirror)\/http:\/\/[\d.:]+\/)?([^/]+)$/.exec(req.url) ?? []
  if (!release || name !== release.file) { res.statusCode = 404; res.end(); return }
  if (mirror) fromMirror++
  const m = ranges && /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '')
  const [from, to] = m ? [+m[1], +m[2] + 1] : [0, served.length]
  if (m) { res.statusCode = 206; res.setHeader('content-range', `bytes ${from}-${to - 1}/${served.length}`) }
  res.setHeader('content-length', to - from)
  const lost = breaks > 0 && breaks--
  for (let at = from; at < to && !res.destroyed; at += 32768) {
    if (lost && at > from + 40_000) { res.destroy(); return }
    res.write(served.subarray(at, Math.min(to, at + 32768)))
    if (slow) await new Promise((r) => setTimeout(r, slow))
  }
  res.end()
})
server.unref()
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const env = { CINNABAR_UPDATE_FROM: `http://127.0.0.1:${server.address().port}` }

// Whoever does not want it is not looked after.
const quiet = await start({ env, settings: { checkUpdates: false } })
await quiet.page.waitForTimeout(1200)
const unasked = [...asked]
const alone = await quiet.page.locator('.status-update').innerText()
await quiet.close()

let t = await start({ open: 'a.md', files: { 'a.md': 'x\n', 'b.md': 'second\n' }, env })
const now = (await t.app.evaluate(({ app }) => app.getVersion())).replace('+', '.')
const label = () => t.page.locator('.status-update').innerText()
const labelled = (text) => t.page.waitForFunction((x) => document.querySelector('.status-update').innerText.includes(x), text, { timeout: 8000 })
const card = () => t.page.evaluate(() => { const c = document.getElementById('update-card'); return c.hidden ? null : c.innerText.replace(/\s+/g, ' ').trim() })
const says = (text) => t.page.waitForFunction((x) => { const c = document.getElementById('update-card'); return !c.hidden && c.innerText.includes(x) }, text, { timeout: 8000 })
const press = (name) => t.page.locator('#update-card button', { hasText: name }).click()
const stored = () => { const d = join(t.profile, 'update'); return existsSync(d) ? readdirSync(d, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => f.name) : [] }
const taskbar = () => t.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; if (!w.__bar) { w.__bar = []; const f = w.setProgressBar.bind(w); w.setProgressBar = (x) => { w.__bar.push(x); f(x) } } return w.__bar })
let failed = 0
const step = async (name, fn) => {
  try { await fn(); assert.deepEqual(t.errors.splice(0), []); console.log(`  ok    update › ${name}`) } catch (e) {
    failed++; t.errors.length = 0
    await t.shot(`FAIL-update-${name.replace(/\W+/g, '_')}`).catch(() => {})
    console.log(`  FAIL  update › ${name}\n        ${String(e.message).split('\n').slice(0, 20).join('\n        ')}`)
  }
}

await step('at the start the newer version is offered at the lower right, without taking the focus', async () => {
  assert.deepEqual(unasked, [])
  assert.equal(alone, `v${now}`)
  await says('有新版本 99.0.0')
  assert.equal(await label(), `v${now} 可更新到 99.0.0`)
  assert.match(await card(), new RegExp(`当前版本 ${now}，安装包 2\\.9 MB`))
  assert.deepEqual(asked, ['/latest.yml'])
  await t.type('y')
  assert.equal(await t.text(), 'yx\n')
  await t.press('Control+z')
  const [c, w] = await t.page.evaluate(() => { const r = document.getElementById('update-card').getBoundingClientRect(); return [[r.right, r.bottom], [innerWidth, innerHeight]] })
  assert.ok(w[0] - c[0] < 30 && w[1] - c[1] < 50, `${c} in ${w}`)
})
await step('later means later: the note stays, and a click opens the card again', async () => {
  await press('以后再说')
  assert.equal(await card(), null)
  assert.equal(await label(), `v${now} 可更新到 99.0.0`)
  await t.page.locator('.status-update').click()
  await says('有新版本 99.0.0')
  assert.deepEqual(asked, ['/latest.yml'])
  await t.page.locator('.update-close').click()
})
await step('a window that is still loading shows the card, and the file it was given, once it is there', async () => {
  const fresh = t.app.waitForEvent('window')
  // Within one go, so that the page of the new window cannot be listening yet.
  await t.app.evaluate(({ BrowserWindow, Menu, dialog }, path) => {
    const { showOpenDialog } = dialog
    dialog.showOpenDialog = async () => { dialog.showOpenDialog = showOpenDialog; return { canceled: false, filePaths: [path] } }
    const all = (items) => items.flatMap((i) => [i, ...(i.submenu ? all(i.submenu.items) : [])])
    const items = all(Menu.getApplicationMenu().items)
    const click = (label) => items.find((i) => i.label.startsWith(label)).click()
    const before = BrowserWindow.getAllWindows()
    click('新建窗口')
    // It is the one in use. No window of a test asks for the focus, but Windows gives it to any of them when another program closes its own.
    for (const w of before) w.isFocused = () => false
    BrowserWindow.getAllWindows().find((w) => !before.includes(w)).emit('focus')
    click('检查更新')
    click('打开…')
  }, join(t.work, 'b.md'))
  const page = await fresh
  const shows = (text) => page.waitForFunction((x) => { const c = document.getElementById('update-card'); return !!c && !c.hidden && c.innerText.includes(x) }, text, { timeout: 5000 })
  await shows('有新版本 99.0.0')
  await page.waitForFunction(() => window.__app.name === 'b.md' && window.__app.editor.getText() === 'second\n', null, { timeout: 5000 })
  const gone = page.waitForEvent('close')
  await page.evaluate(() => window.cinnabar.closeWindow(true)).catch(() => {})
  await gone
  await t.app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) delete w.isFocused })
})
await step('while it asks, it says so, and one can go on writing', async () => {
  // Releases have three numbers, versions between them four.
  release = { ...next, version: now.split('.').slice(0, 3).join('.') }
  wait = 900
  await t.cmd('checkUpdate')
  await labelled('正在检查更新')
  await says('正在检查更新')
  await t.page.locator('#write').click()
  await t.type('z')
  assert.match(await t.text(), /z/)
  assert.equal(await label(), '正在检查更新…')
  await says('已经是最新版本')
  assert.equal(await label(), `v${now} 已是最新`)
  await t.press('Control+z')
  wait = 0
  release = null
  await t.cmd('checkUpdate')
  await says('已经是最新版本')
  await t.page.waitForFunction((v) => document.querySelector('.status-update').innerText === v, `v${now}`, { timeout: 9000 })
})
await step('a server that sends rubbish does no harm', async () => {
  release = { ...next, file: '../evil.exe' }
  await t.cmd('checkUpdate')
  await says('没能检查更新')
  assert.match(await card(), /格式不对/)
  release = next
  // The first try meets a dead connection; nobody hears of it.
  dead = 1
  await press('再试一次')
  await says('有新版本 99.0.0')
  assert.deepEqual(stored(), [])
})
await step('the download shows how far it is, in every window, and can be paused', async () => {
  slow = 120
  await taskbar()
  await press('下载')
  await labelled('正在下载')
  await t.page.waitForFunction(() => { const n = Number(/(\d+)%/.exec(document.querySelector('.status-update').innerText)?.[1]); const w = parseFloat(document.querySelector('.status-update .md-bar > span').style.width); return n >= 20 && n < 100 && Math.abs(w - n) <= 2 })
  await t.page.waitForFunction(() => /\d\.\d \/ 2\.9 MB.*MB\/s，不到 1 分钟.*4 个线程：官方线路 4/s.test(document.getElementById('update-card').innerText))
  assert.ok((await taskbar()).some((x) => x > 0 && x < 1))
  await press('暂停')
  await says('继续下载')
  assert.equal((await taskbar()).at(-1), -1)
  assert.deepEqual(stored().sort(), [`${next.file}.map`, `${next.file}.part`])
  const files = asked.length
  await t.page.waitForTimeout(400)
  assert.equal(asked.length, files)
})
await step('after another start it goes on where it stopped, also when the line breaks', async () => {
  const dirs = { dir: t.dir }
  await t.close({ keep: true })
  asked.length = 0
  t = await start({ reuse: dirs, open: 'a.md', settings: null, env })
  await says('继续下载')
  slow = 5
  breaks = 3
  await press('继续下载')
  await says('99.0.0 已下载好')
  assert.equal(await label(), '99.0.0 可以安装了')
  const parts = asked.filter((x) => x.includes('bytes=')).map((x) => +/=(\d+)-/.exec(x)[1])
  // Four pieces, three of which had to be asked for again; none starts from its beginning.
  assert.ok(parts.length >= 7 && parts.every((x) => x % 750_000 > 0), parts.join())
  assert.deepEqual(stored(), [next.file])
  slow = 0
})
await step('what was downloaded before is offered for installing at once', async () => {
  const dirs = { dir: t.dir }
  await t.close({ keep: true })
  asked.length = 0
  t = await start({ reuse: dirs, open: 'a.md', settings: null, env })
  await says('99.0.0 已下载好')
  assert.deepEqual(asked, ['/latest.yml'])
})
await step('mirrors are used as chosen in the preferences, also in the middle of a download', async () => {
  const dirs = { dir: t.dir }
  await t.close({ keep: true })
  asked.length = 0
  release = { ...next, version: '99.0.5', file: 'Cinnabar-Setup-99.0.5.exe' }
  t = await start({ reuse: dirs, open: 'a.md', settings: { updateSource: 'official' }, env: { ...env, CINNABAR_UPDATE_MIRRORS: `${env.CINNABAR_UPDATE_FROM}/mirror/` } })
  await says('有新版本 99.0.5')
  slow = 60
  await press('下载')
  await t.page.waitForFunction(() => /官方线路 \d/.test(document.getElementById('update-card').innerText))
  assert.equal(fromMirror, 0)
  await t.page.evaluate(() => window.cinnabar.setSettings({ updateSource: 'mirror' }))
  await t.page.waitForFunction(() => /个线程：镜像 \d/.test(document.getElementById('update-card').innerText), null, { timeout: 8000 })
  const before = asked.filter((x) => x.startsWith('/Cinnabar')).length
  slow = 0
  await says('99.0.5 已下载好')
  assert.ok(fromMirror > 0)
  assert.equal(asked.filter((x) => x.startsWith('/Cinnabar')).length, before)
  // What is new is never asked of a mirror.
  assert.deepEqual(asked.filter((x) => x.includes('latest.yml')), ['/latest.yml'])
  await t.page.evaluate(() => window.cinnabar.setSettings({ updateSource: 'auto' }))
})
await step('a changed installer is thrown away, and so is one for a release that is no longer the newest', async () => {
  const dirs = { dir: t.dir }
  await t.close({ keep: true })
  served = Buffer.from(installer); served[1000] ^= 1
  release = { ...next, version: '99.1.0', file: 'Cinnabar-Setup-99.1.0.exe' }
  t = await start({ reuse: dirs, open: 'a.md', settings: null, env })
  await says('有新版本 99.1.0')
  await press('下载')
  await says('不完整或被改动过')
  assert.equal(await label(), '下载中断')
  assert.deepEqual(stored(), [])
  served = installer
})
await step('a server or proxy that knows nothing of parts will do, too', async () => {
  ranges = false
  await press('重新下载')
  await says('99.1.0 已下载好')
  const file = readdirSync(join(t.profile, 'update'), { recursive: true }).find((f) => String(f).endsWith('.exe'))
  assert.ok(readFileSync(join(t.profile, 'update', String(file))).equals(installer))
})
const note = join(t.dir, 'started.json')
await t.app.evaluate((_e, path) => {
  const cp = process.getBuiltinModule('node:child_process')
  cp.spawn = (...call) => { process.getBuiltinModule('node:fs').writeFileSync(path, JSON.stringify(call)); return { unref() {} } }
  process.getBuiltinModule('node:module').syncBuiltinESMExports()
}, note)
await step('unsaved text is asked about before the installer starts', async () => {
  await t.page.locator('#write').click()
  await t.type('没保存')
  await t.answer(2)
  await press('现在安装')
  await t.page.waitForTimeout(400)
  assert.equal(await t.page.evaluate(() => window.__app.dirty), true)
  assert.equal(existsSync(note), false)
  assert.equal(await label(), '99.1.0 可以安装了')
})
await step('the installer starts when the app has ended', async () => {
  const gone = new Promise((r) => t.app.process().once('exit', r))
  await t.answer(1)
  asked.length = 0
  await press('现在安装')
  assert.ok(await Promise.race([gone.then(() => true), new Promise((r) => setTimeout(r, 8000, false))]), 'the app did not end')
  assert.deepEqual(asked, [])
  const [path, args] = JSON.parse(readFileSync(note, 'utf8'))
  assert.match(path, /\\update\\99\.1\.0-\w+\\Cinnabar-Setup-99\.1\.0\.exe$/)
  assert.ok(readFileSync(path).equals(installer))
  assert.deepEqual(args, ['--updated', '--force-run'])
})
await t.close()
process.exitCode = failed ? 1 : 0
