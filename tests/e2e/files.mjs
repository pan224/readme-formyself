import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

const gbk = Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0xb1, 0xea, 0xcc, 0xe2, 0xb2, 0xe2, 0xca, 0xd4, 0xa3, 0xac, 0xd5, 0xe2, 0xca, 0xc7, 0xd2, 0xbb, 0xb6, 0xce, 0xce, 0xc4, 0xd7, 0xd6, 0xa1, 0xa3])
const wait = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 5000 })

await suite('files', {
  open: 'a.md',
  files: { 'a.md': '# A\r\nline\r\n\r\n* x\r\n', 'b.md': 'bee', 'sub/c.md': 'find the needle here', 'gbk.md': gbk, 'note10.md': '', 'note2.md': '', 'skip.exe': 'x', 'root.png': '' }
}, {
  'opens from the command line and lists the folder': async (t) => {
    assert.match(await t.text(), /^# A\nline/)
    await t.cmd('fileTree')
    await wait(t, () => document.querySelectorAll('.file-node').length >= 6)
    const names = await t.page.locator('.file-node .file-name').allTextContents()
    assert.deepEqual(names, ['sub', 'a', 'b', 'gbk', 'note2', 'note10'])
    assert.equal(await t.page.locator('.file-node.active').textContent(), 'a')
    await t.shot('files')
  },
  'saves with minimal changes and original line endings': async (t) => {
    await t.press('Control+End')
    await t.type('!')
    assert.equal(await t.page.evaluate(() => window.__app.dirty), true)
    await wait(t, () => true)
    await t.press('Control+s')
    await wait(t, () => !window.__app.dirty)
    assert.equal(readFileSync(join(t.work, 'a.md'), 'utf8'), '# A\r\nline\r\n\r\n* x!\r\n')
  },
  'reloads external changes': async (t) => {
    writeFileSync(join(t.work, 'a.md'), 'changed outside\n')
    await wait(t, () => window.__app.editor.getText() === 'changed outside\n')
    assert.equal(await t.page.evaluate(() => window.__app.dirty), false)
  },
  'opens other files from the tree, and unsaved work stays in its tab': async (t) => {
    await t.type('dirty ')
    await t.page.locator('.file-node', { hasText: /^b$/ }).click()
    await wait(t, () => window.__app.editor.getText() === 'bee')
    assert.equal(readFileSync(join(t.work, 'a.md'), 'utf8'), 'changed outside\n')
    assert.equal(await t.page.locator('.tab.unsaved').textContent(), 'a')
    // Closed without saving.
    await t.answer(1)
    await t.page.locator('.tab.unsaved').click({ button: 'middle' })
    await wait(t, () => document.getElementById('tabs').hidden && window.__app.name === 'b.md')
    assert.equal(readFileSync(join(t.work, 'a.md'), 'utf8'), 'changed outside\n')
  },
  'detects and keeps GBK': async (t) => {
    await t.page.locator('.file-node', { hasText: /^gbk$/ }).click()
    await wait(t, () => window.__app.editor.getText().startsWith('中文标题'))
    await t.press('Control+End')
    await t.type('OK')
    await t.press('Control+s')
    await wait(t, () => !window.__app.dirty)
    assert.deepEqual(readFileSync(join(t.work, 'gbk.md')), Buffer.concat([gbk, Buffer.from('OK')]))
  },
  'creates, renames and trashes files': async (t) => {
    await t.page.evaluate(() => { void window.__app.sidebar.create('newFile', window.__app.sidebar.folder) })
    await t.page.waitForSelector('.file-rename')
    await t.type('fresh')
    await t.press('Enter')
    await wait(t, () => window.__app.name === 'fresh.md')
    assert.ok(existsSync(join(t.work, 'fresh.md')))
    await t.page.evaluate(() => { void window.__app.sidebar.rename({ path: window.__app.file.path, name: 'fresh.md' }) })
    await t.page.waitForSelector('.file-rename')
    await t.press('Control+a')
    await t.type('renamed.md')
    await t.press('Enter')
    await wait(t, () => window.__app.name === 'renamed.md')
    assert.ok(existsSync(join(t.work, 'renamed.md')) && !existsSync(join(t.work, 'fresh.md')))
  },
  'searches the folder and jumps to the line': async (t) => {
    await t.press('Control+Shift+f')
    await t.type('needle')
    await t.page.waitForSelector('.search-hit')
    await t.shot('search')
    // Results that come late must not fill a field that has been emptied, or stand under another word.
    await t.press('Control+a')
    await t.press('Delete')
    await wait(t, () => !document.querySelector('.search-hit'))
    await t.type('needle')
    await t.page.waitForSelector('.search-hit')
    await t.page.locator('.search-hit').first().click()
    await wait(t, () => window.__app.name === 'c.md')
  },
  'quick open': async (t) => {
    await t.page.locator('#write').click()
    await t.press('Control+p')
    await t.type('nt10')
    await wait(t, () => document.querySelector('.qo-item.active .qo-name')?.textContent === 'note10.md')
    await t.press('Enter')
    await wait(t, () => window.__app.name === 'note10.md')
  },
  'quick open finds titles, headings and commands': async (t) => {
    const top = () => t.page.evaluate(() => { const x = document.querySelector('.qo-item.active'); return x && [x.querySelector('.qo-name').textContent, x.querySelector('.qo-title')?.textContent ?? '', x.querySelector('.qo-path').textContent] })
    const first = (name) => wait(t, (n) => document.querySelector('.qo-item.active .qo-name')?.textContent === n, name)
    mkdirSync(join(t.work, '标定'))
    writeFileSync(join(t.work, '标定/2024-03.md'), '# 三月的陀螺记录\n\n' + '一行\n\n'.repeat(80) + '## 3.1 零偏漂移\n\n文字\n\n' + '一行\n\n'.repeat(80))
    await t.press('Control+p')
    await t.type('陀螺')
    await first('2024-03.md')
    assert.deepEqual(await top(), ['2024-03.md', '三月的陀螺记录', '标定'])
    await t.shot('quick-title')
    // A heading of another document, looked for without its number.
    await t.press('Control+a')
    await t.type('#零偏')
    await first('3.1 零偏漂移')
    assert.deepEqual(await top(), ['3.1 零偏漂移', '', '2024-03.md  —  标定'])
    await t.shot('quick-heading')
    await t.press('Enter')
    await wait(t, () => window.__app.name === '2024-03.md' && window.__app.editor.view.state.selection.$from.parent.textContent === '3.1 零偏漂移')
    const y = await t.page.evaluate(() => { const { view } = window.__app.editor; return view.coordsAtPos(view.state.selection.from).top - document.getElementById('content').getBoundingClientRect().top })
    assert.ok(y > 0 && y < 90, `${y}`)
    // Those of this one as they are now, saved or not.
    await t.type('（改）')
    await t.press('Control+p')
    await t.type('#')
    await first('三月的陀螺记录')
    assert.deepEqual(await t.page.locator('.qo-name').allTextContents(), ['三月的陀螺记录', '（改）3.1 零偏漂移'])
    await t.press('ArrowDown', 'Enter')
    await t.press('Control+z')
    // Commands, which work on what was selected.
    await t.caret('文字', 0)
    await t.press('Shift+End', 'Control+p')
    await t.type('》加粗')
    await first('加粗')
    await t.shot('quick-command')
    await t.press('Enter')
    await wait(t, () => window.__app.editor.getText().includes('**文字**'))
    await t.press('Control+z')
    await wait(t, () => !window.__app.dirty)
    // A mark shows what is switched on, and nothing found says so.
    await t.press('Control+p')
    await t.type('>没有这样的命令')
    await wait(t, () => document.querySelector('.qo-empty')?.textContent === '没有匹配的命令')
    await t.press('Escape')
    assert.equal(await t.page.evaluate(() => window.__app.editor.view.hasFocus()), true)
    await t.press('Control+w')
    await wait(t, () => window.__app.name === 'note10.md')
  },
  'save as and new window': async (t) => {
    await t.type('# New doc')
    await t.saveTo(join(t.work, 'saved.md'))
    await t.press('Control+Shift+s')
    await wait(t, () => window.__app.name === 'saved.md')
    assert.match(readFileSync(join(t.work, 'saved.md'), 'utf8'), /^# New doc/)
    const [win] = await Promise.all([t.app.waitForEvent('window'), t.press('Control+Shift+n')])
    await win.waitForFunction(() => window.__app)
    assert.equal(await win.evaluate(() => window.__app.editor.getText()), '')
    await win.evaluate(() => window.__app.run('close'))
  },
  'image import copies into assets': async (t) => {
    await t.page.evaluate(() => window.cinnabar.setSettings({ imageInsertAction: 'copyToAssets', imageNaming: 'original' }))
    await t.page.waitForTimeout(100)
    await t.page.evaluate(async () => {
      const c = document.createElement('canvas')
      c.width = c.height = 8
      const blob = await new Promise((r) => c.toBlob(r))
      await window.__app.images.insertFiles([new File([blob], 'x.png', { type: 'image/png' })])
    })
    assert.match(await t.text(), /!\[image\]\(assets\/image-\d+\.png\)/)
    assert.equal(readdirSync(join(t.work, 'assets')).length, 1)
    await t.page.waitForFunction(() => { const i = document.querySelector('#write .md-image img'); return i && i.naturalWidth === 8 })
  },
  'drafts are written while unsaved': async (t) => {
    await t.type('draft me')
    await t.page.waitForTimeout(2300)
    const [f] = readdirSync(join(t.profile, 'drafts')).filter((x) => x.endsWith('.json'))
    assert.match(JSON.parse(readFileSync(join(t.profile, 'drafts', f), 'utf8')).content, /draft me/)
  },
  'cancelling close keeps the window': async (t) => {
    await t.answer(2)
    await t.cmd('close')
    await t.page.waitForTimeout(200)
    assert.match(await t.text(), /draft me/)
  }
})
