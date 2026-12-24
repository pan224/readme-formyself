/** Texts that could get lost between tabs, windows, drafts and versions, when files are locked, broken or in odd encodings. */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import iconv from 'iconv-lite'
import { assert, start } from './harness.mjs'

const files = { 'a.md': '# 甲\n\n甲文\n', 'b.md': '# 乙\n\n乙文\n', 'c.md': '# 丙\n\n丙文\n' }
const settings = { sidebarVisible: true, sidebarMode: 'files' }
let t
const at = (name) => join(t.work, name)
const read = (name) => readFileSync(at(name), 'utf8')
const wait = (ms) => t.page.waitForTimeout(ms)
const until = (fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 5000 })
const shows = (name) => until((x) => window.__app.name === x && !window.__app.tab.left, name)
const open = async (name, o) => { await t.page.evaluate(([p, x]) => window.__app.openPath(p, x), [at(name), o]); await shows(name) }
const dirty = () => t.page.evaluate(() => window.__app.dirty)
const names = () => t.page.evaluate(() => window.__app.tabs.map((x) => x.file.path?.split('\\').pop() ?? ''))
const toast = (text) => until((x) => [...document.querySelectorAll('.md-toast')].some((e) => e.innerText.includes(x)), text)
/** What is asked, in order; each question is answered with the next number, the last one again and again. */
const answers = (...list) => t.app.evaluate(({ dialog }, r) => { globalThis.__asked = []; dialog.showMessageBox = async (_w, o) => { globalThis.__asked.push(o.message); return { response: r.length > 1 ? r.shift() : r[0] } } }, list)
const asked = () => t.app.evaluate(() => globalThis.__asked)
const save = async () => { await t.cmd('save'); await until(() => !window.__app.dirty) }
/** Replaces how files are written: \`how\` gets the real function and its arguments. */
const writing = (how) => t.app.evaluate((_e, source) => {
  const fs = process.getBuiltinModule('node:fs/promises')
  globalThis.__write ??= fs.writeFile
  fs.writeFile = new Function('real', `return ${source}`)()(globalThis.__write)
  process.getBuiltinModule('node:module').syncBuiltinESMExports()
}, String(how))
const slow = (ms) => writing(`(real) => async (p, d, o) => { if (/\\.md$/.test(String(p))) await new Promise((r) => setTimeout(r, ${ms})); return real(p, d, o) }`)
const folderOf = (name) => join(t.profile, 'history', createHash('sha256').update(at(name).toLowerCase()).digest('hex').slice(0, 24))
const versions = (name) => { const f = folderOf(name); return existsSync(f) ? readdirSync(f).filter((x) => x.endsWith('.gz')).sort().map((x) => gunzipSync(readFileSync(join(f, x))).toString()) : [] }
const seed = (name, text) => {
  mkdirSync(folderOf(name), { recursive: true })
  writeFileSync(join(folderOf(name), 'path.txt'), at(name))
  const time = Date.now() - 7_200_000
  writeFileSync(join(folderOf(name), `${time}-${time + 60_000}-${text.replace(/\s+/g, '').length}.gz`), gzipSync(text))
}
const drafts = () => readdirSync(join(t.profile, 'drafts')).filter((f) => f.endsWith('.json')).map((f) => join(t.profile, 'drafts', f))
const crash = async (meanwhile = () => {}) => {
  const { dir } = t
  await t.page.evaluate(() => window.__app.draftSoon.flush())
  for (let i = 0; i < 40 && !drafts().length; i++) await wait(50)
  await t.close({ keep: true })
  await meanwhile()
  t = await start({ reuse: { dir }, settings: null })
}
/** The page of the window that opens next. */
const nextWindow = async (work) => {
  const [page] = await Promise.all([t.app.waitForEvent('window'), work()])
  await page.waitForFunction(() => window.__app && !window.__app.tab.fresh)
  return page
}
const moveOut = () => nextWindow(() => t.page.evaluate(() => window.__app.moveOut(window.__app.tab)))

const [part, parts] = (process.argv[2] ?? '1/1').split('/').map(Number)
let count = 0
const step = async (name, options, fn) => {
  if (count++ % parts !== part - 1) return
  t = await start({ files, open: 'a.md', settings, ...options })
  try { await fn(); assert.deepEqual(t.errors.splice(0), []); console.log(`  ok    keeping › ${name}`) } catch (e) {
    process.exitCode = 1
    await t.shot(`FAIL-keeping-${name.replace(/\W+/g, '_')}`).catch(() => {})
    console.log(`  FAIL  keeping › ${name}\n        ${String(e.message).split('\n').slice(0, 20).join('\n        ')}`)
  }
  await t.close()
}

await step('a temporary tab whose file was deleted stays', {}, async () => {
  await open('b.md', { temp: true })
  await open('a.md')
  rmSync(at('b.md'))
  await until(() => window.__app.tabs.some((x) => x.news === null))
  await open('c.md', { temp: true })
  assert.deepEqual((await names()).sort(), ['a.md', 'b.md', 'c.md'])
})
const big5 = (s) => iconv.encode(s, 'big5')
await step('the encoding chosen for a file counts whenever it is read', { files: { ...files, 'big.md': big5('# 繁體\n\n這是一段文字\n') } }, async () => {
  await open('big.md')
  assert.notEqual(await t.text(), '# 繁體\n\n這是一段文字\n')
  await t.cmd('reopenEncoding', 'big5')
  await until(() => window.__app.editor.getText().includes('這是一段文字'))
  writeFileSync(at('big.md'), big5('# 繁體\n\n這是別人的文字\n'))
  await until(() => window.__app.editor.getText() === '# 繁體\n\n這是別人的文字\n')
  await t.caret('文字', 2)
  await t.type('X')
  await until(() => window.__app.dirty)
  const text = await t.page.evaluate((p) => window.cinnabar.versionText(p, 'file'), at('big.md'))
  assert.equal(text, '# 繁體\n\n這是別人的文字\n')
  await save()
  assert.equal(iconv.decode(readFileSync(at('big.md')), 'big5'), '# 繁體\n\n這是別人的文字X\n')
  const page = await moveOut()
  assert.equal(await page.evaluate(() => window.__app.editor.getText()), '# 繁體\n\n這是別人的文字X\n')
})
await step('recovered text does not overwrite what others wrote before the end', {}, async () => {
  await answers(2)
  await t.caret('甲文', 2)
  await t.type('我的')
  // The change comes before the draft is written, and nobody hears of it.
  await crash(() => {
    writeFileSync(at('a.md'), '# 甲\n\n别人的\n')
    const [file] = drafts()
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), time: Date.now() + 5000 }))
  })
  assert.equal(await t.text(), '# 甲\n\n甲文我的\n')
  await answers(2)
  await t.cmd('save')
  await wait(400)
  assert.match((await asked()).join(), /已被其他程序修改/)
  assert.equal(read('a.md'), '# 甲\n\n别人的\n')
})
await step('a failed "Save As" leaves the text with its own file', {}, async () => {
  await t.caret('甲文', 2)
  await t.type('我的')
  await writing(`(real) => async (p, d, o) => { if (/b\\.md$/.test(String(p))) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return real(p, d, o) }`)
  await t.saveTo(at('b.md'))
  await t.cmd('saveAs')
  await toast('保存失败')
  await wait(200)
  assert.deepEqual(drafts().map((f) => JSON.parse(readFileSync(f, 'utf8')).path), [at('a.md')])
  // Nor onto one that is open elsewhere with text of its own.
  await writing('(real) => real')
  await open('b.md')
  await t.caret('乙文', 2)
  await t.type('未存')
  await open('c.md')
  await t.cmd('saveAs')
  await toast('正在另一个标签页或窗口中打开')
  assert.equal(read('b.md'), files['b.md'])
})
await step('a version that is only written in another way can be restored, saved and undone', { files: { 'a.md': '# 标题\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n尾\n' } }, async () => {
  const [now, then] = [read('a.md'), '标题\n===\n\n| a   | b   |\n|:----|-----|\n| 1   | 2   |\n\n尾\n'.replace(':', '-')]
  seed('a.md', then)
  await t.caret('尾', 1)
  await t.type('X')
  await save()
  const restore = async () => {
    await t.page.evaluate(() => window.__app.inTurn(() => window.__app.openHistory(true)))
    await until(() => document.querySelector('.history-list button:last-child'))
    await t.page.locator('.history-list button').last().click()
    await until(() => window.__app.version)
    await t.page.evaluate(() => window.__app.inTurn(() => window.__app.restore()))
  }
  await t.press('Backspace')
  await save()
  assert.equal(read('a.md'), now)
  await restore()
  assert.equal(await t.text(), then)
  assert.equal(await dirty(), true)
  await t.page.locator('.md-toast button').last().click()
  await until((x) => window.__app.editor.getText() === x, now)
  assert.equal(await dirty(), false)
  await restore()
  await save()
  assert.equal(read('a.md'), then)
})
await step('saving that breaks off half-way leaves the old text', {}, async () => {
  await writing(`(real) => { let n = 0; return async (p, d, o) => { if (!/a\\.md$/.test(String(p)) || n++) return real(p, d, o); await real(p, d.subarray(0, 6), o); throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }) } }`)
  await answers(0)
  await t.caret('甲文', 2)
  await t.type('X')
  await t.cmd('save')
  await toast('磁盘空间不足')
  assert.equal(read('a.md'), files['a.md'])
  assert.equal(await dirty(), true)
  await wait(500)
  // Nobody else was at work.
  await save()
  assert.deepEqual(await asked(), [])
  assert.equal(read('a.md'), '# 甲\n\n甲文X\n')
})
await step('a tab moves to its window with its text, whatever its file is like', { files: { ...files, 'crlf.md': 'eins\r\nzwei\r\n' } }, async () => {
  await open('b.md')
  // Reading fails as long as another program holds it.
  await t.app.evaluate((_e, p) => {
    const fs = process.getBuiltinModule('node:fs/promises')
    const real = fs.readFile
    fs.readFile = async (x, o) => { if (String(x) === p) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return real(x, o) }
    process.getBuiltinModule('node:module').syncBuiltinESMExports()
  }, at('b.md'))
  const page = await moveOut()
  assert.equal(await page.evaluate(() => window.__app.editor.getText()), files['b.md'])
  await t.page.evaluate(() => window.__app.showGuide())
  await until(() => window.__app.tab.guide)
  const guide = await moveOut()
  assert.ok(await guide.evaluate(() => window.__app.editor.getText().length > 500))
  assert.equal(await guide.evaluate(() => window.__app.dirty), false)
  // How its lines end was changed, and not saved.
  await open('crlf.md')
  await t.cmd('lineEnding', 'lf')
  const lines = await moveOut()
  assert.equal(await lines.evaluate(() => window.__app.file.lineEnding), 'lf')
  await lines.evaluate(() => window.__app.save())
  assert.equal(read('crlf.md'), 'eins\nzwei\n')
})
await step('news about a file is not lost with its old name, and what others wrote is kept', {}, async () => {
  await open('b.md')
  await open('a.md')
  writeFileSync(at('b.md'), '# 乙\n\n别人的\n')
  await until(() => window.__app.tabs.some((x) => x.news))
  await t.page.evaluate((p) => window.__app.sidebar.op('rename', p, 'neu.md'), at('b.md'))
  await open('neu.md')
  await until(() => window.__app.editor.getText() === '# 乙\n\n别人的\n')
  await answers(0)
  await t.caret('别人的', 3)
  await t.type('我的')
  const text = '# 乙\n\n别人写了很长的一段文字，在这里。\n'
  writeFileSync(at('neu.md'), text)
  for (let i = 0; i < 60 && !(await asked()).length; i++) await wait(50)
  await save()
  assert.equal(read('neu.md'), '# 乙\n\n别人的我的\n')
  await wait(200)
  assert.ok(versions('neu.md').includes(text), versions('neu.md').join('|'))
})
await step('what is typed while a tab closes and saves is asked about', { settings: { ...settings, autoSave: true } }, async () => {
  await open('b.md')
  await slow(500)
  await answers(0)
  await t.caret('乙文', 2)
  await t.type('一')
  await t.press('Control+w')
  await wait(150)
  await t.type('二三')
  await until(() => window.__app.tabs.length === 1)
  assert.equal(read('b.md'), '# 乙\n\n乙文一二三\n')
  assert.equal((await asked()).length, 1)
})
