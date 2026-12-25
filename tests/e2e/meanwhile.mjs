/** One thing while another is still under way or out of view: closing during an upload, undoing from another tab, saving elsewhere from source mode. */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import iconv from 'iconv-lite'
import { assert, start, suite } from './harness.mjs'

const svg = (w) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="10"><rect width="100%" height="100%" fill="teal"/></svg>`
const until = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 8000 })
const open = async (t, name) => { await t.page.evaluate((p) => window.__app.openPath(p), join(t.work, name)); await t.page.evaluate(() => window.__app.turn); await until(t, (n) => window.__app.name === n, name.split('/').at(-1)) }
const put = async (t, name, text) => { mkdirSync(join(t.work, name, '..'), { recursive: true }); writeFileSync(join(t.work, name), text); await open(t, name) }
const text = (t, name) => readFileSync(join(t.work, name), 'utf8').replaceAll('\r\n', '\n')
const set = (t, patch) => t.page.evaluate((p) => window.cinnabar.setSettings(p), patch)
const uploads = (t) => set(t, { imageInsertAction: 'upload', imageUploadCommand: `node "${join(t.work, 'up.cjs')}"` })
/** Answers questions with one button, and counts them. */
const questions = (t, response) => t.app.evaluate(({ dialog }, r) => { globalThis.__asked = 0; dialog.showMessageBox = async () => { globalThis.__asked++; return { response: r, checkboxChecked: false } } }, response)
const asked = (t) => t.app.evaluate(() => globalThis.__asked)
const pasteImage = (t) => t.page.evaluate(() => {
  const dt = new DataTransfer()
  dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'image.png', { type: 'image/png' }))
  window.__app.editor.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
})
const versions = async (t, count) => {
  if (!await t.page.evaluate(() => window.__app.historyOpen && window.__app.settings.sidebarVisible)) await t.cmd('history')
  await until(t, (n) => document.querySelectorAll('.history-list button').length === n, count)
}

await suite('meanwhile', { files: { 'a.md': '# 甲\n\n正文\n', 'b.md': '# 乙\n', 'pic.svg': svg(50), 'up.cjs': 'setTimeout(() => console.log("https://example.invalid/up.png"), 900)' }, open: 'a.md' }, {
  'closing waits for a picture that is being uploaded, and then asks': async (t) => {
    await t.page.route('https://example.invalid/**', (r) => r.fulfill({ contentType: 'image/svg+xml', body: svg(30) }))
    await uploads(t)
    await open(t, 'b.md')
    await open(t, 'a.md')
    await questions(t, 2)
    const insert = () => t.page.evaluate((p) => { const app = window.__app; void app.hold(app.images.insertPaths([p])) }, join(t.work, 'pic.svg'))
    for (const close of [() => t.cmd('close'), () => t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())]) {
      await t.press('Control+End')
      const before = await asked(t)
      await insert()
      await close()
      await until(t, () => window.__app.dirty)
      for (let i = 0; i < 40 && await asked(t) === before; i++) await t.page.waitForTimeout(50)
      assert.equal(await asked(t), before + 1)
      assert.match(await t.text(), /up\.png/)
      await t.page.evaluate(() => window.__app.turn)
    }
    assert.equal(text(t, 'a.md'), '# 甲\n\n正文\n')
    await t.press('Control+z', 'Control+z')
    assert.equal(await t.text(), '# 甲\n\n正文\n')
  },
  'a picture that takes a while comes where it was pasted': async (t) => {
    for (const [then, want] of [
      [async () => { await t.caret('第二段', 0); await t.press('Shift+End') }, '图：![image](https://example.invalid/up.png)\n\n第二段。\n\n第三段。\n'],
      [async () => { await t.caret('第三段', 0); await t.type('接着写') }, '图：![image](https://example.invalid/up.png)\n\n第二段。\n\n接着写第三段。\n'],
      [async () => { await t.type('又写') }, '图：![image](https://example.invalid/up.png)又写\n\n第二段。\n\n第三段。\n'],
      [async () => {}, '图：![image](https://example.invalid/up.png)\n\n第二段。\n\n第三段。\n']
    ]) {
      await t.load('图：\n\n第二段。\n\n第三段。\n')
      await t.caret('图：', 2)
      await pasteImage(t)
      await then()
      await until(t, () => window.__app.editor.getText().includes('up.png'))
      assert.equal(await t.text(), want)
    }
    // Typing went on where the caret was.
    await t.load('图：\n\n第二段。\n')
    await t.caret('图：', 2)
    await pasteImage(t)
    await t.caret('第二段', 3)
    await until(t, () => window.__app.editor.getText().includes('up.png'))
    await t.type('字')
    assert.equal(await t.text(), '图：![image](https://example.invalid/up.png)\n\n第二段字。\n')
    // In source mode as well.
    await t.load('图：\n\n第二段。\n')
    await t.cmd('sourceMode')
    await t.press('Control+Home', 'End')
    await t.page.evaluate((p) => { const app = window.__app; void app.hold(app.images.insertPaths([p])) }, join(t.work, 'pic.svg'))
    await t.press('Control+End')
    await t.type('尾')
    await until(t, () => window.__app.editor.getText().includes('up.png'))
    assert.match(await t.text(), /^图：!\[pic\]\(https:\/\/example\.invalid\/up\.png\)\n\n第二段。\n尾$/)
    await t.cmd('sourceMode')
    await set(t, { imageInsertAction: 'copyToFolder', imageUploadCommand: '' })
    await t.page.unroute('https://example.invalid/**')
    await t.load('# 甲\n\n正文\n')
    assert.ok(await t.page.evaluate(() => window.__app.save()))
  },
  'undoing a restore works on its own document': async (t) => {
    await put(t, 'u1.md', '# 甲\n\n正文\n')
    await put(t, 'u2.md', '# 乙\n\n乙文\n')
    await t.press('Control+End')
    await t.type('新字')
    const second = await t.text()
    await open(t, 'u1.md')
    await t.press('Control+End')
    await t.type('甲改')
    const first = await t.text()
    assert.ok(await t.page.evaluate(() => window.__app.save()))
    await versions(t, 2)
    await t.page.locator('.history-list button').nth(1).click()
    await until(t, () => window.__app.version)
    await t.page.locator('.version-restore').click()
    await until(t, () => document.querySelector('.md-toast button'))
    await open(t, 'u2.md')
    await t.page.locator('.md-toast button').click()
    await until(t, () => window.__app.name === 'u1.md')
    await until(t, (s) => window.__app.editor.getText() === s, first)
    await open(t, 'u2.md')
    assert.equal(await t.text(), second)
  },
  'what is copied and counted of a version is that version': async (t) => {
    await put(t, 'v.md', '# 计划\n\n第一段 one two。\n\n- 买菜\n- 扫地\n\n最后一段。\n')
    // Counted a moment after the document has come.
    await t.page.waitForTimeout(400)
    const before = await t.page.locator('.status-words').textContent()
    await t.page.evaluate(() => { const { editor } = window.__app; editor.replaceText('# 计划\n\n第一段 one three。\n\n后来加的一段。\n\n- 买菜\n- 后来的一项\n\n## 后来的标题\n\n最后一段。\n'); window.__app.onChange(true) })
    assert.ok(await t.page.evaluate(() => window.__app.save()))
    await versions(t, 2)
    await t.page.locator('.history-list button').nth(1).click()
    await until(t, () => window.__app.version)
    assert.ok(await t.page.evaluate(() => /后来/.test(document.querySelector('#write').textContent)))
    await until(t, (s) => document.querySelector('.status-words').textContent === s, before)
    await t.page.locator('#write p').first().click()
    await t.press('Control+a', 'Control+a')
    const copied = await t.page.evaluate(() => { const d = new DataTransfer(); window.__app.editor.view.dom.dispatchEvent(new ClipboardEvent('copy', { clipboardData: d, bubbles: true, cancelable: true })); return d.getData('text/plain') })
    assert.doesNotMatch(copied, /后来/)
    for (const x of ['计划', 'one two', '买菜', '扫地', '最后一段']) assert.ok(copied.includes(x), x)
    await t.press('Escape')
    await until(t, () => !window.__app.version)
  },
  'saving in another folder brings the pictures along, from source mode too, and leaves no version nobody wrote': async (t) => {
    for (const source of [false, true]) {
      const [from, to] = [`from${source}`, `to${source}`]
      mkdirSync(join(t.work, from, 'image_md'), { recursive: true })
      mkdirSync(join(t.work, from, 'img'))
      mkdirSync(join(t.work, to))
      writeFileSync(join(t.work, from, 'image_md/甲-1-q.svg'), svg(60))
      writeFileSync(join(t.work, from, 'img/p.svg'), svg(50))
      await put(t, `${from}/s.md`, '# 甲\n\n![图](img/p.svg)\n\n![图](image_md/甲-1-q.svg)\n\nend\n')
      if (source) await t.cmd('sourceMode')
      await t.saveTo(join(t.work, to, 's2.md'))
      await t.cmd('saveAs')
      await until(t, () => window.__app.name === 's2.md' && !window.__app.dirty && !window.__app.saving)
      assert.equal(text(t, `${to}/s2.md`), `# 甲\n\n![图](../${from}/img/p.svg)\n\n![图](asset/s2/image/甲-1-q.svg)\n\nend\n`)
      assert.deepEqual(readdirSync(join(t.work, to, 'asset/s2/image')), ['甲-1-q.svg'])
      if (source) await t.cmd('sourceMode')
      await until(t, () => [...document.querySelectorAll('#write img')].map((x) => x.naturalWidth).filter(Boolean).join() === '50,60')
      await versions(t, 1)
    }
  },
  'a new text in source mode takes its pictures along at the first save': async (t) => {
    mkdirSync(join(t.work, 'fresh'))
    await t.cmd('new')
    await until(t, () => !window.__app.file.path)
    await t.type('# 新')
    await t.press('Enter')
    await t.page.evaluate(async () => {
      const c = document.createElement('canvas')
      c.width = c.height = 4
      const b = await new Promise((r) => c.toBlob(r))
      await window.__app.hold(window.__app.images.insertFiles([new File([b], 'image.png', { type: 'image/png' })]))
    })
    await t.cmd('sourceMode')
    await t.saveTo(join(t.work, 'fresh/neu.md'))
    await t.cmd('save')
    await until(t, () => window.__app.name === 'neu.md' && !window.__app.dirty && !window.__app.saving)
    assert.match(text(t, 'fresh/neu.md'), /^# 新\n\n!\[image\]\(asset\/neu\/image\/新-1\.png\)\n?$/)
    assert.ok(existsSync(join(t.work, 'fresh/asset/neu/image/新-1.png')))
    await t.cmd('sourceMode')
  },
  'after a save in source mode, undoing on the page is unsaved': async (t) => {
    await put(t, 'src.md', '正文\n')
    await t.cmd('sourceMode')
    await t.press('Control+End')
    await t.type('一')
    await t.cmd('save')
    await until(t, () => !window.__app.dirty)
    await t.type('二')
    await t.cmd('sourceMode')
    await t.press('Control+z')
    assert.equal(await t.text(), '正文\n')
    assert.equal(text(t, 'src.md'), '正文\n一')
    assert.equal(await t.page.evaluate(() => window.__app.dirty), true)
    await t.cmd('save')
    await until(t, () => !window.__app.dirty)
    // Without a change in between it is still saved.
    await t.cmd('sourceMode')
    await t.press('Control+End')
    await t.type('三')
    await t.cmd('save')
    await until(t, () => !window.__app.dirty)
    await t.cmd('sourceMode')
    assert.equal(await t.page.evaluate(() => window.__app.dirty), false)
  },
  'reading a file again keeps the encoding that was chosen for it': async (t) => {
    const jp = '# 見出し\n\n日本語のテキストです。\n'
    await put(t, 'jp.md', iconv.encode(jp, 'shift_jis'))
    await t.cmd('reopenEncoding', 'shift_jis')
    await until(t, (s) => window.__app.editor.getText() === s, jp)
    await t.press('Control+End')
    await t.type('X')
    await questions(t, 1)
    writeFileSync(join(t.work, 'jp.md'), iconv.encode(jp + '\n追加\n', 'shift_jis'))
    await t.press('Control+s')
    await until(t, (s) => window.__app.editor.getText() === s, jp + '\n追加\n')
    await t.press('Control+End')
    await t.type('追')
    await t.cmd('save')
    await until(t, () => !window.__app.dirty)
    assert.equal(iconv.decode(readFileSync(join(t.work, 'jp.md')), 'shift_jis').trimEnd(), jp + '\n追加追')
  },
  'Replace All takes whole words, and leaves pictures their names': async (t) => {
    const replace = async (from, to, flag) => {
      await t.cmd('replace')
      await t.page.evaluate(([a, b, w]) => { const { find } = window.__app; find.flags.wholeWord = !!w; find.input.value = a; find.replaceInput.value = b; find.replace(true) }, [from, to, flag])
      await t.press('Escape')
    }
    const words = '版本 1，第 12 页，第1页，2021 年，max_1，v1\n'
    for (const source of [false, true]) {
      await t.load(words)
      if (source) await t.cmd('sourceMode')
      await replace('1', '9', true)
      assert.equal(await t.text(), '版本 9，第 12 页，第9页，2021 年，max_1，v1\n', `in source mode: ${source}`)
      if (source) await t.cmd('sourceMode')
    }
    await t.load('İstanbul: teh cat and teh dog, teh\n')
    await replace('TEH', 'the')
    assert.equal(await t.text(), 'İstanbul: the cat and the dog, the\n')
    mkdirSync(join(t.work, 'trip/image_md'), { recursive: true })
    writeFileSync(join(t.work, 'trip/image_md/东京第一天-1-pic.svg'), svg(50))
    await put(t, 'trip/r.md', '## 东京第一天\n\n到了东京。![pic](image_md/东京第一天-1-pic.svg)\n')
    await replace('东京', '京都')
    await t.cmd('save')
    await until(t, () => !window.__app.dirty && !window.__app.saving)
    assert.equal(text(t, 'trip/r.md'), '## 京都第一天\n\n到了京都。![pic](image_md/京都第一天-1-pic.svg)\n')
    assert.deepEqual(readdirSync(join(t.work, 'trip/image_md')), ['京都第一天-1-pic.svg'])
  }
})

// Its file goes while another tab is in view, and then the program is ended.
const t = await start({ files: { 'a.md': '# 甲\n\n只在这里的字\n', 'b.md': '# 乙\n' }, open: 'a.md' })
try {
  await open(t, 'b.md')
  rmSync(join(t.work, 'a.md'))
  await until(t, () => window.__app.tabs[0].later.at(-1)?.file === null)
  // Before it has its name, a draft is not finished, and an app that is ended then has none.
  const drafts = () => readdirSync(join(t.profile, 'drafts')).filter((f) => f.endsWith('.json')).length
  for (let i = 0; i < 200 && !drafts(); i++) await t.page.waitForTimeout(50)
  assert.equal(drafts(), 1)
  await t.close({ keep: true })
  const again = await start({ reuse: { dir: t.dir }, settings: null })
  try {
    assert.equal(await again.text(), '# 甲\n\n只在这里的字\n')
    console.log('  ok    meanwhile › the text of a file that goes while its tab is out of view is kept')
  } finally { await again.close() }
} catch (e) { process.exitCode = 1; await t.close().catch(() => {}); console.log('  FAIL  meanwhile › the text of a file that goes while its tab is out of view is kept\n        ' + e.message) }
