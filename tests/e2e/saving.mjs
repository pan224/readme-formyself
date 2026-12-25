/** Saving on slow disks, power failures, and files that go away while they are open. */
import { chmodSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, start } from './harness.mjs'

const files = { 'a.md': '# 一\n\n正文\n', 'sub/b.md': '# 二\n\n别的\n' }
let t
/** Writing a document takes `ms`, during which the file is empty. With `Infinity` it never ends. */
const slow = (ms) => t.app.evaluate((_e, wait) => {
  const fs = process.getBuiltinModule('node:fs/promises')
  const real = globalThis.__write ??= fs.writeFile
  fs.writeFile = async (p, d, o) => {
    if (!/\.md$/.test(String(p))) return real(p, d, o)
    await real(p, '', o)
    await new Promise((r) => { if (wait !== null) setTimeout(r, wait) })
    return real(p, d, o)
  }
  process.getBuiltinModule('node:module').syncBuiltinESMExports()
}, Number.isFinite(ms) ? ms : null)
const binned = () => t.app.evaluate(({ shell }) => { shell.trashItem = async (p) => { process.getBuiltinModule('fs').rmSync(p, { recursive: true }) } })
const read = (name) => readFileSync(join(t.work, name), 'utf8')
const dirty = () => t.page.evaluate(() => window.__app.dirty)
const drafts = () => { const d = join(t.profile, 'drafts'); return existsSync(d) ? readdirSync(d).filter((f) => f.endsWith('.json')) : [] }
const toast = (text) => t.page.waitForFunction((x) => [...document.querySelectorAll('.md-toast')].some((e) => e.innerText.includes(x)), text)
/** What a failed attempt to read the state means here: the window is gone. */
const closed = async () => { for (let i = 0; i < 40; i++) { if (t.page.isClosed()) return true; await new Promise((r) => setTimeout(r, 100)) } return false }

let failed = 0
const step = async (name, options, fn) => {
  t = await start({ files, open: 'a.md', ...options })
  try { await fn(); assert.deepEqual(t.errors.splice(0), []); console.log(`  ok    saving › ${name}`) } catch (e) {
    failed++
    await t.shot(`FAIL-saving-${name.replace(/\W+/g, '_')}`).catch(() => {})
    console.log(`  FAIL  saving › ${name}\n        ${String(e.message).split('\n').slice(0, 20).join('\n        ')}`)
  }
  await t.close()
}

await step('closing right after saving asks nothing, even if the disk is slow', {}, async () => {
  await slow(500)
  await t.caret('正文', 2)
  await t.type('X')
  await t.cmd('save')
  await t.cmd('requestClose')
  assert.ok(await closed(), 'still open')
  assert.equal(read('a.md'), '# 一\n\n正文X\n')
  assert.deepEqual(drafts(), [])
})
await step('its own slow saving is not taken for another program', {}, async () => {
  await slow(700)
  await t.app.evaluate(({ dialog }) => { globalThis.__asked = []; dialog.showMessageBox = async (_w, o) => { globalThis.__asked.push(o.message); return { response: 0 } } })
  await t.caret('正文', 2)
  await t.type('X')
  await t.cmd('save')
  await t.page.waitForTimeout(100)
  await t.type('YZ')
  await t.page.waitForTimeout(1300)
  assert.equal(await t.text(), '# 一\n\n正文XYZ\n')
  assert.equal(read('a.md'), '# 一\n\n正文X\n')
  assert.equal(await dirty(), true)
  assert.deepEqual(await t.app.evaluate(() => globalThis.__asked), [])
  // Somebody else's changes are still noticed.
  await t.press('Control+s')
  await t.page.waitForFunction(() => !window.__app.dirty)
  await t.page.waitForTimeout(400)
  writeFileSync(join(t.work, 'a.md'), '# 一\n\n别人写的\n')
  await t.page.waitForFunction(() => window.__app.editor.getText().includes('别人写的'))
})
await step('text survives when the app ends in the middle of saving', {}, async () => {
  await slow(Infinity)
  await t.caret('正文', 2)
  await t.type('重要')
  await t.cmd('save')
  await t.page.waitForTimeout(500)
  assert.equal(read('a.md'), '')
  const { dir } = t
  await t.close({ keep: true })
  t = await start({ reuse: { dir }, settings: null })
  assert.equal(await t.text(), '# 一\n\n正文重要\n')
  assert.equal(await dirty(), true)
})
await step('a file deleted outside stays deleted until the user saves', { settings: { autoSave: true } }, async () => {
  rmSync(join(t.work, 'a.md'))
  await toast('已被删除或移动')
  await t.page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await t.caret('正文', 2)
  await t.type('X')
  await t.page.waitForTimeout(1900)
  assert.equal(existsSync(join(t.work, 'a.md')), false)
  assert.equal(await dirty(), true)
  // Back again as it was, for example from another branch: nothing is left to save.
  writeFileSync(join(t.work, 'a.md'), '# 一\n\n正文X\n')
  await t.page.waitForFunction(() => !window.__app.dirty)
  rmSync(join(t.work, 'a.md'))
  await t.page.waitForFunction(() => window.__app.dirty)
  await t.cmd('save')
  await t.page.waitForFunction(() => !window.__app.dirty)
  assert.equal(read('a.md'), '# 一\n\n正文X\n')
})
await step('deleting the open file in the side bar leaves an empty window', {}, async () => {
  await binned()
  await t.page.evaluate(() => { window.__app.patch({ sidebarVisible: true }); return window.__app.sidebar.draw() })
  await t.page.evaluate((p) => window.__app.sidebar.op('trash', p), join(t.work, 'a.md'))
  assert.equal(await t.text(), '')
  assert.equal(await dirty(), false)
  assert.equal(await t.page.evaluate(() => window.__app.file.path), null)
  assert.equal(existsSync(join(t.work, 'a.md')), false)
})
await step('with unsaved text in it, or in a folder, the text stays', { open: 'sub/b.md' }, async () => {
  await binned()
  await t.caret('别的', 2)
  await t.type('没存')
  await t.page.evaluate((p) => window.__app.sidebar.op('trash', p), join(t.work, 'sub'))
  await toast('已被删除或移动')
  assert.equal(await t.text(), '# 二\n\n别的没存\n')
  assert.equal(await dirty(), true)
  await t.cmd('save')
  await t.page.waitForFunction(() => !window.__app.dirty)
  assert.equal(read('sub/b.md'), '# 二\n\n别的没存\n')
})
await step('says in words why it cannot save', {}, async () => {
  chmodSync(join(t.work, 'a.md'), 0o444)
  await t.caret('正文', 2)
  await t.type('X')
  await t.cmd('save')
  await toast('没有权限，或者文件是只读的')
  assert.equal(await dirty(), true)
  assert.equal(read('a.md'), '# 一\n\n正文\n')
  chmodSync(join(t.work, 'a.md'), 0o666)
})
process.exitCode = failed ? 1 : 0
