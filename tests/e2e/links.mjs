/** Links between documents: written with `[[`, followed, and listed below the outline of the document they lead to. */
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

const files = {
  'notes/我.md': '# 我\n\n开头\n',
  'notes/做饭 入门.md': '# 做饭\n\n先读[我](我.md)再说。\n\n还有[这里](我.md#开头)。\n',
  'notes/深/计划(1).md': '# 计划\n\n- 见 [**我**](../我.md)\n',
  'notes/深/别的.md': '# 别的\n\n`[我](../我.md)` 不算\n',
  'notes/十.md': '# 十\n'
}
const settings = { sidebarVisible: true, sidebarMode: 'outline' }
const list = (t) => t.page.evaluate(() => { const b = [...document.querySelectorAll('.md-suggest')].find((x) => !x.hidden); return b ? [...b.children].map((x) => x.textContent + (x.className === 'active' ? '*' : '')) : null })
const until = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 5000 })
const shown = (t) => until(t, () => [...document.querySelectorAll('.md-suggest')].some((x) => !x.hidden))
const at = (t, name) => join(t.work, name)
const openFile = async (t, name) => { await t.page.evaluate((p) => window.__app.openPath(p), at(t, name)); await until(t, (n) => window.__app.name === n, name.split('/').at(-1)) }
const linksOf = async (t) => { await until(t, () => !document.querySelector('.sidebar-links').hidden); return t.page.evaluate(() => [...document.querySelector('.sidebar-links').children].map((x) => x.textContent)) }

await suite('links', { files, open: 'notes/我.md', settings }, {
  'two brackets offer the documents of the folder, and write an ordinary link': async (t) => {
    await t.page.evaluate((p) => window.__app.sidebar.setFolder(p), at(t, 'notes'))
    await t.caret('开头', 2)
    await t.type('，见[[')
    await shown(t)
    assert.deepEqual(await list(t), ['做饭 入门*', '十', '别的深', '计划(1)深'])
    await t.type('计划')
    await until(t, () => [...document.querySelectorAll('.md-suggest')].some((x) => !x.hidden && x.childElementCount === 2 && x.textContent.startsWith('计划(1)')))
    await t.shot('links-suggest')
    await t.press('Enter')
    assert.equal(await t.text(), '# 我\n\n开头，见[计划(1)](深/计划%281%29.md)\n')
    assert.equal(await list(t), null)
    await t.type('。[[')
    await shown(t)
    await t.press('ArrowDown', 'ArrowUp', 'Tab')
    assert.equal(await t.text(), '# 我\n\n开头，见[计划(1)](深/计划%281%29.md)。[做饭 入门](做饭%20入门.md)\n')
    assert.equal(await t.page.locator('#write a, #write [data-href]').count(), 2)
    // One step takes it back.
    await t.press('Control+z')
    assert.ok((await t.text()).includes('。[['))
    await t.press('Control+z', 'Control+z')
  },
  'nothing comes up in code, after a backslash, or once Esc was pressed': async (t) => {
    await t.load('一\n')
    await t.press('Control+End')
    await t.type(' `[[')
    await t.page.waitForTimeout(250)
    assert.equal(await list(t), null)
    await t.load('一\n')
    await t.press('Control+End')
    await t.type(' [[')
    await shown(t)
    await t.press('Escape')
    assert.equal(await list(t), null)
    await t.type('x')
    await t.page.waitForTimeout(250)
    assert.equal(await list(t), null)
    assert.equal(await t.text(), '一 [[x]]\n')
    // Enter is Enter again.
    await t.press('End', 'Enter')
    assert.equal(await t.page.evaluate(() => window.__app.editor.view.state.doc.childCount), 2)
  },
  'a name that does not exist becomes a link to a new document': async (t) => {
    await t.load('一\n')
    await t.press('Control+End')
    await t.type('[[新的一篇')
    await until(t, () => [...document.querySelectorAll('.md-suggest')].some((x) => !x.hidden && x.textContent.includes('新文档')))
    await t.press('Enter')
    assert.equal(await t.text(), '一[新的一篇](新的一篇.md)\n')
    await t.answer(0)
    const box = await t.page.locator('#write [data-href]').first().boundingBox()
    await t.page.keyboard.down('Control')
    await t.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await t.page.keyboard.up('Control')
    await until(t, () => window.__app.name === '新的一篇.md')
    assert.ok(existsSync(at(t, 'notes/新的一篇.md')))
    await t.cmd('close')
    await until(t, () => window.__app.name === '我.md')
    await t.press('Control+z', 'Control+z', 'Control+z', 'Control+z')
  },
  'below the outline are the documents that link to this one': async (t) => {
    assert.deepEqual(await linksOf(t), ['链接到本文的文档2', '做饭 入门', '先读我再说。', '还有这里。', '计划(1)', '见 我'])
    assert.deepEqual(await t.page.locator('.sidebar-links mark').allTextContents(), ['我', '这里', '我'])
    await t.shot('links')
    await t.page.locator('.sidebar-links .search-hit').nth(1).click()
    await until(t, () => window.__app.name === '做饭 入门.md')
    assert.equal(await t.page.evaluate(() => window.__app.editor.view.state.selection.$from.parent.textContent), '还有[这里](我.md#开头)。')
    // Nothing leads there.
    await t.page.waitForTimeout(500)
    assert.equal(await t.page.locator('.sidebar-links').isHidden(), true)
    // As soon as something does, it is there.
    writeFileSync(at(t, 'notes/十.md'), '# 十\n\n[来](<做饭 入门.md>)\n')
    assert.deepEqual(await linksOf(t), ['链接到本文的文档1', '十', '来'])
    // Folded up, it stays so.
    await t.page.locator('.sidebar-links summary').click()
    await openFile(t, 'notes/我.md')
    await until(t, () => document.querySelectorAll('.link-from').length === 2)
    assert.equal(await t.page.evaluate(() => document.querySelector('.sidebar-links').open), false)
    await t.page.locator('.sidebar-tab').first().click()
    assert.equal(await t.page.locator('.sidebar-links').isHidden(), true)
  }
})
