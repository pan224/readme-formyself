/** Things that show after a while: computers that do not answer, a profile that cannot be written, many windows, many documents. */
import { execFileSync, spawn } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, root, start } from './harness.mjs'

let failed = 0
async function step(label, options, fn) {
  const t = await start(options)
  try {
    await fn(t)
    assert.deepEqual(t.errors, [], 'renderer errors')
    console.log(`  ok    lasting › ${label}`)
  } catch (e) {
    failed++
    console.log(`  FAIL  lasting › ${label}\n        ${String(e.message).split('\n').slice(0, 30).join('\n        ')}`)
  } finally { await t.close() }
}
/** Nothing answers at these addresses, which are kept for examples; Windows tries for about a minute. */
const far = (n) => `\\\\192.0.2.${n}\\share\\x.md`
const profile = (t, name) => join(t.profile, name)
const until = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 8000 })

const jobs = []
jobs.push(step('files on a computer that does not answer hold nothing up', { files: { 'a.md': 'a\n', 'b.md': 'b\n' }, open: 'a.md' }, async (t) => {
  await t.page.evaluate((p) => window.cinnabar.openPath(p), join(t.work, 'b.md'))
  await until(t.page, () => window.__app.name === 'b.md')
  await t.page.waitForTimeout(1300)
  await t.close({ keep: true })
  const state = JSON.parse(readFileSync(profile(t, 'state.json'), 'utf8'))
  writeFileSync(profile(t, 'state.json'), JSON.stringify({ ...state, recentFiles: [far(1), ...state.recentFiles, far(1).replace('x', 'y'), join(t.work, 'gone.md')], closedFiles: [far(2), join(t.work, 'a.md')], lastFile: far(3) }))
  const began = performance.now()
  const again = await start({ reuse: t, settings: { onLaunch: 'lastFile' } })
  try {
    assert.ok(performance.now() - began < 9000, `the start took ${Math.round(performance.now() - began)} ms`)
    // The main process goes on answering while it waits.
    const [files, slowest] = await again.page.evaluate(async () => {
      let done = false
      let worst = 0
      const asks = (async () => { while (!done) { const at = performance.now(); await window.cinnabar.readClipboardText(); worst = Math.max(worst, performance.now() - at); await new Promise((r) => setTimeout(r, 20)) } })()
      const { files } = await window.cinnabar.recent()
      done = true
      await asks
      return [files, worst]
    })
    assert.ok(slowest < 500, `blocked for ${Math.round(slowest)} ms`)
    assert.deepEqual(files.map((f) => f.split('\\').at(-1)).sort(), ['a.md', 'b.md', 'x.md', 'y.md'])
    await again.cmd('reopenClosed')
    await again.page.waitForTimeout(2500)
    assert.ok(await again.page.evaluate(async () => { const at = performance.now(); await window.cinnabar.readClipboardText(); return performance.now() - at }) < 500)
  } finally { await again.close() }
}))
jobs.push(step('settings that cannot be written still hold', { files: { 'a.md': 'a\n', 'b.md': 'b\n' }, open: 'a.md' }, async (t) => {
  await t.app.evaluate(() => { globalThis.__thrown = []; process.on('uncaughtExceptionMonitor', (e) => { globalThis.__thrown.push(e.message) }) })
  await t.cmd('zoomIn')
  await until(t.page, () => window.__app.settings.zoom === 1.1)
  await t.page.waitForTimeout(1200)
  const names = ['settings.json', 'state.json'].map((x) => profile(t, x))
  for (const x of names) execFileSync('attrib', ['+r', x])
  try {
    await t.cmd('zoomIn')
    await until(t.page, () => window.__app.settings.zoom === 1.2)
    await t.page.evaluate((p) => window.cinnabar.openPath(p), join(t.work, 'b.md'))
    await until(t.page, () => window.__app.name === 'b.md')
    await t.page.waitForTimeout(1300)
    assert.deepEqual(await t.app.evaluate(() => globalThis.__thrown), [])
  } finally { for (const x of names) execFileSync('attrib', ['-r', x]) }
}))
jobs.push(step('windows stay on the screen, and the next start is where the last one was', { files: { 'a.md': 'a\n' }, open: 'a.md' }, async (t) => {
  const area = await t.app.evaluate(({ BrowserWindow, screen }) => {
    const w = BrowserWindow.getAllWindows()[0]
    const { workArea: a } = screen.getDisplayMatching(w.getBounds())
    w.setBounds({ x: a.x + 40, y: a.y + 40, width: 900, height: a.height - 150 })
    return a
  })
  const first = await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getNormalBounds())
  for (let i = 0; i < 6; i++) { const w = t.app.waitForEvent('window'); await t.cmd('newWindow'); await (await w).waitForFunction(() => window.__app) }
  const all = await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getNormalBounds()))
  assert.equal(all.length, 7)
  for (const b of all) assert.ok(b.y + b.height <= area.y + area.height && b.x + b.width <= area.x + area.width, JSON.stringify({ b, area }))
  // The one that is closed last was put beside the others and never moved.
  await t.app.evaluate(async ({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id).slice(0, -1)) { const gone = new Promise((r) => w.once('closed', r)); w.close(); await gone } })
  const gone = new Promise((r) => t.app.process().once('exit', r))
  await t.app.evaluate(({ BrowserWindow }) => { setTimeout(() => BrowserWindow.getAllWindows()[0].close()) })
  await gone
  const { bounds } = JSON.parse(readFileSync(profile(t, 'state.json'), 'utf8'))
  assert.ok(Math.abs(bounds.x - first.x) < 3 && Math.abs(bounds.y - first.y) < 3, JSON.stringify({ bounds, first }))
}))
jobs.push(step('documents that were closed are forgotten', { files: { 'a.md': 'a\n', ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`l${i}.md`, Array.from({ length: 1500 }, (_, k) => `## H ${i}-${k}\n\nparagraph ${i}-${k} with some words in it that go on for a while, **bold** and [link](b.md) ${i * 1500 + k}\n`).join('\n')])) }, open: 'a.md' }, async (t) => {
  const cdp = await t.page.context().newCDPSession(t.page)
  await cdp.send('Performance.enable')
  const heap = async () => {
    for (let i = 0; i < 4; i++) { await cdp.send('HeapProfiler.collectGarbage'); await t.page.waitForTimeout(100) }
    return (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'JSHeapUsedSize').value / 1e6
  }
  const through = async (from, to) => {
    for (let i = from; i < to; i++) {
      await t.page.evaluate(async (p) => { await window.__app.openPath(p) }, join(t.work, `l${i}.md`))
      await t.page.evaluate(async () => { while (window.__app.tabs.length > 1) await window.__app.inTurn(() => window.__app.closeNow(window.__app.tabs.at(-1), true)) })
    }
  }
  // Some views are kept on purpose, so that a file is there at once when one returns to it.
  await through(0, 5)
  const some = await heap()
  await through(5, 12)
  const more = await heap()
  assert.ok(more - some < 6, `${some.toFixed(1)} -> ${more.toFixed(1)} MB`)
}))
jobs.push(step('preferences show what is changed elsewhere, also after a click in them', { files: { 'a.md': 'a\n' }, open: 'a.md' }, async (t) => {
  let prefs = t.app.waitForEvent('window')
  await t.cmd('preferences')
  prefs = await prefs
  await prefs.waitForSelector('#prefs-nav button')
  await prefs.locator('#prefs-nav button').nth(1).click()
  const box = prefs.locator('#pref-showStatusBar')
  const was = await box.isChecked()
  await box.click()
  await until(t.page, (x) => window.__app.settings.showStatusBar === x, !was)
  await t.cmd('toggleStatusBar')
  await until(t.page, (x) => window.__app.settings.showStatusBar === x, was)
  await prefs.waitForFunction((x) => document.querySelector('#pref-showStatusBar').checked === x, was, { timeout: 3000 })
  assert.equal(await prefs.evaluate(() => document.activeElement.id), 'pref-showStatusBar')
}))
jobs.push(step('keys of the number pad without Num Lock, and commands that have no place in source mode', { files: { 'a.md': 'one two **three** four\n' }, open: 'a.md' }, async (t) => {
  await t.caret('one two', 7)
  const cdp = await t.page.context().newCDPSession(t.page)
  for (const [key, code, vk] of [['ArrowLeft', 'Numpad4', 37], ['End', 'Numpad1', 35], ['PageDown', 'Numpad3', 34]]) for (const type of ['rawKeyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, modifiers: 2, isKeypad: true })
  assert.equal(await t.text(), 'one two **three** four\n')
  for (const type of ['rawKeyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: '2', code: 'Numpad2', windowsVirtualKeyCode: 98, modifiers: 2, isKeypad: true })
  assert.equal(await t.text(), '## one two **three** four\n')
  await t.press('Control+z')
  await t.caret('three', 2)
  await t.cmd('sourceMode')
  for (const id of ['alert', 'deleteScope', 'tableCopy']) await t.cmd(id)
  await t.cmd('sourceMode')
  assert.equal(await t.text(), 'one two **three** four\n')
  await t.press('Control+z')
  assert.equal(await t.text(), 'one two **three** four\n')
}))
jobs.push(step('a document that is not there is not passed over in silence', { files: { 'a.md': 'a\n' }, open: 'a.md' }, async (t) => {
  await t.app.evaluate(({ dialog }) => { globalThis.__said = []; dialog.showErrorBox = (title, text) => { globalThis.__said.push(text) } })
  const again = spawn(...(process.env.CINNABAR_EXE ? [process.env.CINNABAR_EXE, [join(t.work, 'gone.md')]] : [join(root, 'node_modules/electron/dist/electron.exe'), [root, join(t.work, 'gone.md')]]), { env: { ...process.env, CINNABAR_USER_DATA: t.profile, CINNABAR_E2E: '1' }, stdio: 'ignore' })
  const gone = new Promise((r) => again.once('exit', r))
  let said = []
  for (let i = 0; i < 60 && !said.length; i++) { await t.page.waitForTimeout(100); said = await t.app.evaluate(() => globalThis.__said) }
  await gone
  assert.equal(said.length, 1)
  assert.match(said[0], /gone\.md/)
  assert.equal(await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1)
}))
jobs.push(step('a drive that needs some seconds to wake up is waited for', { files: { 'a.md': 'a\n', 'E/b.md': 'b\n', 'E/c.md': 'c\n' }, open: 'a.md' }, async (t) => {
  await t.app.evaluate(({ dialog }) => {
    globalThis.__said = []
    dialog.showErrorBox = (_title, text) => { globalThis.__said.push(text) }
    const fs = process.getBuiltinModule('node:fs/promises')
    let awake = 0
    for (const name of ['stat', 'readFile', 'readdir']) {
      const real = fs[name]
      fs[name] = async (path, ...rest) => { if (/[\\/]E[\\/]/.test(String(path))) { awake ||= Date.now() + 2500; await new Promise((r) => setTimeout(r, awake - Date.now())) } return real(path, ...rest) }
    }
    process.getBuiltinModule('node:module').syncBuiltinESMExports()
  })
  const open = (name) => t.app.evaluate(({ app }, path) => { app.emit('second-instance', {}, ['x', path], 'C:/') }, join(t.work, name))
  await open('E/gone.md')
  await open('E/b.md')
  await until(t.page, () => window.__app.name === 'b.md')
  await open('E/c.md')
  await until(t.page, () => window.__app.name === 'c.md')
  const said = await t.app.evaluate(() => globalThis.__said)
  assert.equal(said.length, 1)
  assert.match(said[0], /gone\.md[\s\S]*找不到/)
}))
jobs.push((async () => {
  // Its file is on a computer that is off, and it shows a picture from there.
  const path = far(5), text = 'typed\n\n![](\\\\192.0.2.5\\share\\p.png)\n'
  await step('a draft whose file cannot be read just now is not called deleted', {
    drafts: { 'x1.json': { id: 'x1', path, content: text, time: Date.now(), of: { encoding: 'utf-8', bom: false, lineEnding: 'lf', mtime: 5 } } }
  }, async (t) => {
    assert.equal(await t.text(), text)
    assert.deepEqual(await t.page.evaluate(() => [window.__app.name, window.__app.dirty, window.__app.tab.gone, window.__app.tab.file.mtime]), ['x.md', true, false, 5])
    assert.match(await t.page.evaluate(() => document.querySelector('.md-toast')?.textContent ?? ''), /没有回应/)
    const slowest = await t.page.evaluate(async () => {
      let worst = 0
      for (const until = performance.now() + 2500; performance.now() < until;) { const at = performance.now(); await window.cinnabar.readClipboardText(); worst = Math.max(worst, performance.now() - at); await new Promise((r) => setTimeout(r, 20)) }
      return worst
    })
    assert.ok(slowest < 1000, `the main process did not answer for ${Math.round(slowest)} ms`)
    await t.answer(1)
  })
})())
await Promise.all(jobs)
process.exitCode = failed ? 1 : 0
