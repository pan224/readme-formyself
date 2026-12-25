/** With a title bar of our own, tabs and menus share one row. */
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

const files = { 'a.md': '# 甲\n\n甲文\n', 'b.md': '# 乙\n\n乙文\n', 'c.md': '# 丙\n\n丙文\n', 'd.md': '# 丁\n\n丁文\n', 'e.md': '# 戊\n\n戊文\n' }
const open = (t, ...names) => t.page.evaluate(async (all) => { for (const p of all) await window.__app.openPath(p) }, names.map((n) => join(t.work, n)))
const box = (t, sel) => t.page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } }, sel)
const width = (t, w) => t.app.evaluate(({ BrowserWindow }, x) => BrowserWindow.getAllWindows()[0].setContentSize(x, 640), w)
const until = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 5000 })
const panels = (t) => t.page.evaluate(() => [...document.querySelectorAll('.menu-panel')].map((x) => [...x.querySelectorAll('.menu-label')].map((y) => y.textContent)))
const names = (t) => t.page.locator('.tab-name').allTextContents()

const steps = (style) => ({ open: 'a.md', files, settings: { windowStyle: style, sidebarVisible: false } })
await suite('tabbar', steps('unified'), {
  'takes no height from the text': async (t) => {
    await width(t, 1000)
    const alone = await box(t, '#content')
    await open(t, 'b.md', 'c.md')
    await until(t, () => document.querySelectorAll('.tab').length === 3)
    assert.deepEqual(await box(t, '#content'), alone)
    const [bar, tabs, menus] = [await box(t, '#titlebar'), await box(t, '#tabs'), await box(t, '.menu-names')]
    assert.ok(tabs.top >= bar.top && tabs.bottom === bar.bottom, 'in the bar')
    assert.ok(tabs.left >= menus.right, 'beside the menus')
    // Room for the buttons of Windows, and to take hold of the window.
    assert.ok(tabs.right <= bar.right - 138 - 40, `${tabs.right} of ${bar.right}`)
    assert.equal(await t.page.locator('.titlebar-title').isVisible(), false)
    // All the room there is, or 200 pixels for each.
    assert.ok(Math.abs(tabs.width - Math.min(601, bar.right - 138 - 42 - tabs.left)) < 2, `${tabs.width} wide`)
    await t.shot('tabbar')
  },
  'folds the menus into one button when there are too many tabs for the window': async (t) => {
    await open(t, 'd.md', 'e.md')
    await width(t, 760)
    await until(t, () => document.querySelector('.menu-names').classList.contains('gone'))
    assert.ok((await box(t, '#tabs')).right <= (await box(t, '#titlebar')).right - 138 - 40)
    await t.page.locator('.menu-all').click()
    await until(t, () => document.querySelectorAll('.menu-panel').length === 1)
    const top = (await panels(t))[0]
    assert.deepEqual(top, ['文件', '编辑', '段落', '格式', '视图', '主题', '帮助'])
    await t.shot('tabbar-menu')
    await t.page.locator('.menu-item', { hasText: '格式' }).hover()
    await until(t, () => document.querySelectorAll('.menu-panel').length === 2)
    await t.page.locator('.menu-item', { hasText: '加粗' }).click()
    await until(t, () => !document.querySelector('.menu-panel'))
    await until(t, () => window.__app.editor.getText().includes('**'))
    await t.press('Control+z')
  },
  'and the keys work there as well': async (t) => {
    await t.press('Alt')
    await until(t, () => document.querySelector('.menu-all.active'))
    await t.press('ArrowLeft', 'ArrowDown')
    await until(t, () => document.querySelector('.menu-item.active'))
    await t.press('ArrowDown', 'ArrowLeft', 'ArrowRight')
    await until(t, () => document.querySelectorAll('.menu-panel').length === 2)
    assert.equal((await panels(t))[1][0], '撤销')
    await t.press('Escape', 'Escape')
    assert.deepEqual(await panels(t), [])
    // The letter of a menu opens it, and the arrows lead to the next.
    await t.press('Alt+o')
    await until(t, () => document.querySelector('.menu-panel')?.textContent.includes('加粗'))
    await t.press('ArrowRight')
    await until(t, () => document.querySelector('.menu-panel')?.textContent.includes('显示侧边栏'))
    await t.press('Escape')
    await width(t, 1300)
    await until(t, () => !document.querySelector('.menu-names').classList.contains('gone'))
  },
  'tabs follow the pointer at every zoom': async (t) => {
    await t.page.evaluate(() => window.cinnabar.setSettings({ zoom: 1.5 }))
    await until(t, () => window.__app.settings.zoom === 1.5)
    await t.page.waitForTimeout(200)
    const at = await t.page.locator('.tab').first().boundingBox()
    const next = await t.page.locator('.tab').nth(1).boundingBox()
    await t.page.mouse.move(at.x + 20, at.y + 10)
    await t.page.mouse.down()
    await t.page.mouse.move(at.x + 40, at.y + 10)
    await t.page.mouse.move(at.x + 60, at.y + 10)
    const moved = await t.page.locator('.tab.dragged').boundingBox()
    assert.ok(Math.abs(moved.x - at.x - 40) < 2, `${moved.x - at.x}`)
    await t.page.mouse.move(at.x + 20 + next.width, at.y + 10)
    await t.page.mouse.up()
    assert.deepEqual((await names(t)).slice(0, 2), ['b', 'a'])
    await t.page.evaluate(() => window.cinnabar.setSettings({ zoom: 1 }))
    await until(t, () => window.__app.settings.zoom === 1)
  },
  'have a row of their own in full screen, where there is no title bar': async (t) => {
    await t.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].webContents.send('fullscreen', true) })
    await until(t, () => document.body.classList.contains('fullscreen'))
    assert.equal(await t.page.locator('#titlebar').isVisible(), false)
    assert.equal(await t.page.locator('.tab').count(), 5)
    const [tabs, content] = [await box(t, '#tabs'), await box(t, '#content')]
    assert.ok(tabs.top === 0 && tabs.bottom <= content.top && tabs.width === content.width, JSON.stringify([tabs, content]))
    await t.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].webContents.send('fullscreen', false) })
    await until(t, () => document.querySelector('#titlebar #tabs'))
  }
})
await suite('tabbar', steps('classic'), {
  'is a row above the text below the title bar of Windows': async (t) => {
    await open(t, 'b.md')
    await until(t, () => document.querySelectorAll('.tab').length === 2)
    const [tabs, content] = [await box(t, '#tabs'), await box(t, '#content')]
    assert.ok(tabs.height > 30 && tabs.bottom <= content.top && tabs.width === content.width)
  }
})
