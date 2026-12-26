/** The parts of the window drawn around the document: menu bar, theme panel, preferences. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, output, suite } from './harness.mjs'

const files = { 'a.md': '# 标题\n\n正文 abc\n', 'b.md': 'b' }
const labels = (t, n = 0) => t.page.locator('.menu-panel').nth(n).locator('.menu-label').allTextContents()
const item = (t, text) => t.page.locator('.menu-item', { has: t.page.getByText(text, { exact: true }) })
const settings = (t) => t.page.evaluate(() => window.__app.settings)
const themeIs = (t, id) => t.page.waitForFunction((x) => document.getElementById('theme').dataset.id === x && document.querySelectorAll('#theme').length === 1, id)

await suite('chrome', { open: 'a.md', files }, {
  'the menu opens by mouse, follows the pointer and acts on the selection': async (t) => {
    await t.caret('正文')
    await t.press('Shift+End')
    await t.page.getByRole('menuitem', { name: '文件' }).click()
    await t.page.waitForSelector('.menu-panel')
    assert.ok((await labels(t)).includes('快速打开…'))
    await t.page.locator('.menu-name', { hasText: '格式' }).hover()
    await item(t, '加粗').waitFor()
    await t.shot('menu')
    await item(t, '加粗').click()
    assert.equal(await t.page.locator('.menu-panel').count(), 0)
    await t.page.waitForFunction(() => window.__app.editor.getText().includes('**正文 abc**'))
    await t.press('Control+z')
  },
  'what the documents say about the menu can be found there': async (t) => {
    const plain = (s) => s.replace(/\(&?.\)$|&(?=.)/g, '').replace(/…$/, '')
    const menu = await t.page.evaluate(() => window.cinnabar.menu())
    const names = menu.map((x) => plain(x.label))
    const missing = []
    let seen = 0
    for (const f of ['src/renderer/reference.md', 'src/renderer/guide.md', 'README.md', 'CHANGELOG.md', 'skills/cinnabar-markdown/SKILL.md']) {
      let text = readFileSync(join(import.meta.dirname, '../..', f), 'utf8')
      // Older versions had other menus.
      if (f === 'CHANGELOG.md') text = text.split(/^## /m)[1]
      for (const [, path] of text.matchAll(/(?:\*\*|“)([^*“”→\n]{1,12} → [^*”\n]+?)(?:\*\*|”)/g)) {
        const steps = path.split(' → ').map(plain)
        if (!names.includes(steps[0])) continue
        seen++
        let items = menu
        for (const step of steps) {
          const found = items.find((x) => plain(x.label) === step)
          if (!found) { missing.push(`${f}: ${path}`); break }
          // What comes after that is within its window.
          if (!found.items.length) break
          items = found.items
        }
      }
    }
    assert.deepEqual(missing, [])
    assert.ok(seen > 8, `only ${seen} found`)
  },
  'submenus open to the side and check marks show the state': async (t) => {
    await t.page.locator('.menu-name', { hasText: '视图' }).click()
    await item(t, '专注模式').click()
    await t.page.waitForFunction(() => document.body.classList.contains('on-focus-mode'))
    await t.page.locator('.menu-name', { hasText: '视图' }).click()
    await t.page.waitForSelector('.menu-item.checked:has-text("专注模式")')
    await item(t, '专注模式').click()
    await t.page.locator('.menu-name', { hasText: '文件' }).click()
    await item(t, '导出').hover()
    await t.page.waitForFunction(() => document.querySelectorAll('.menu-panel').length === 2)
    assert.ok((await labels(t, 1)).includes('Word (.docx)'))
    const [a, b] = await Promise.all([0, 1].map((i) => t.page.locator('.menu-panel').nth(i).boundingBox()))
    assert.ok(b.x > a.x + a.width - 10, 'submenu beside its parent')
    await t.shot('submenu')
    await t.page.mouse.click(700, 500)
    assert.equal(await t.page.locator('.menu-panel').count(), 0)
  },
  'the menu works from the keyboard': async (t) => {
    await t.caret('abc', 3)
    await t.press('Alt')
    await t.page.waitForSelector('.menu-name.active:has-text("文件")')
    await t.press('ArrowRight', 'ArrowDown')
    await t.page.waitForSelector('.menu-item.active:has-text("撤销")')
    await t.press('Escape')
    assert.equal(await t.page.locator('.menu-name.active').count(), 0)
    await t.press('Alt+v')
    await t.page.waitForSelector('.menu-item.active:has-text("显示侧边栏")')
    await t.press('Enter')
    await t.page.waitForFunction(() => !document.getElementById('sidebar').hidden)
    await t.press('Control+Shift+L')
    await t.type('!')
    assert.match(await t.text(), /abc!/)
  },
  'the title shows the file and whether it is unsaved': async (t) => {
    await t.page.waitForSelector('.titlebar-title.dirty')
    assert.equal(await t.page.locator('.titlebar-title').textContent(), 'a.md')
    await t.press('Control+s')
    await t.page.waitForSelector('.titlebar-title:not(.dirty)')
  },
  'menus stay in place when the page is zoomed': async (t) => {
    await t.press('Control+Shift+=', 'Control+Shift+=', 'Control+Shift+=')
    await t.page.evaluate(() => { for (let i = 0; i < 4; i++) window.__app.run('zoomIn') })
    await t.page.waitForFunction(() => window.__app.settings.zoom >= 1.4)
    await t.page.waitForTimeout(150)
    const [zoom, bar] = await t.page.evaluate(() => [window.__app.settings.zoom, document.getElementById('titlebar').getBoundingClientRect().height])
    assert.ok(Math.abs(bar * zoom - 36) < 1, `title bar is ${bar * zoom} px high`)
    await t.page.locator('.menu-name', { hasText: '格式' }).click()
    await t.page.waitForSelector('.menu-panel')
    const at = await t.page.evaluate(() => [document.querySelector('.menu-name.active').getBoundingClientRect(), document.querySelector('.menu-panel').getBoundingClientRect()].map((r) => ({ left: r.left, top: r.top, bottom: r.bottom })))
    assert.ok(Math.abs(at[0].left - at[1].left) < 1 && Math.abs(at[0].bottom - at[1].top) < 1, JSON.stringify(at))
    await t.press('Escape')
    await t.cmd('zoomReset')
    await t.page.waitForFunction(() => window.__app.settings.zoom === 1)
  },
  'the theme panel changes theme and text size and returns to the text': async (t) => {
    await t.page.locator('#statusbar .status-item[title^="主题"]').click()
    await t.page.waitForSelector('#theme-panel .swatch')
    assert.equal(await t.page.locator('#theme-panel .swatch').count(), 13)
    assert.deepEqual(await t.page.locator('.swatch[aria-checked=true] .swatch-name').allTextContents(), ['素笺', '夜间'])
    assert.equal(await t.page.locator('.mode-switch [aria-checked=true]').textContent(), '白天')
    assert.deepEqual(await t.page.locator('.swatch-kind').allTextContents(), ['素净', '做事', '书卷'])
    const about = () => t.page.locator('.theme-about').allTextContents()
    assert.match((await about())[0], /白纸松墨/)
    await t.page.locator('.swatch', { hasText: '图纸' }).hover()
    assert.match((await about())[0], /毫米方格纸/)
    await t.shot('theme-panel')
    await t.page.locator('.swatch', { hasText: '磁青' }).click()
    await themeIs(t, 'ciqing')
    assert.equal(await t.page.evaluate(() => document.body.classList.contains('dark')), true)
    assert.equal((await settings(t)).colorMode, 'dark')
    await t.press('ArrowRight')
    await themeIs(t, 'beita')
    assert.match((await about())[1], /拓片/)
    // Up and down go to what stands above and below, across the groups.
    await t.page.locator('.swatch', { hasText: '图纸' }).click()
    await themeIs(t, 'tuzhi')
    await t.press('ArrowDown')
    await themeIs(t, 'xuetao')
    await t.press('ArrowUp')
    await themeIs(t, 'github')
    await t.press('ArrowUp')
    await themeIs(t, 'github')
    await t.page.locator('.swatch', { hasText: '碑拓' }).click()
    await t.page.getByRole('button', { name: '增大字号' }).click()
    assert.equal((await settings(t)).fontSize, 17)
    await t.press('Escape')
    assert.equal(await t.page.locator('#theme-panel').count(), 0)
    assert.ok(await t.page.evaluate(() => window.__app.editor.view.hasFocus()))
    await t.cmd('theme', 'sujian')
  },
  'day, night and the choice of the system': async (t) => {
    const system = (dark) => t.app.evaluate(({ nativeTheme }, d) => {
      Object.defineProperty(nativeTheme, 'shouldUseDarkColors', { configurable: true, get: () => d })
      nativeTheme.emit('updated')
    }, dark)
    await t.cmd('theme', 'ciqing')
    await themeIs(t, 'ciqing')
    await t.page.locator('#statusbar .status-item[title^="主题"]').click()
    await t.page.locator('.mode-switch button', { hasText: '白天' }).click()
    await themeIs(t, 'sujian')
    await t.press('ArrowRight')
    await themeIs(t, 'ciqing')
    await t.press('ArrowRight')
    await t.page.waitForFunction(() => document.querySelector('.mode-switch [aria-checked=true]').textContent === '跟随系统')
    assert.equal(await t.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'system')
    await system(false)
    await themeIs(t, 'sujian')
    await system(true)
    await themeIs(t, 'ciqing')
    // A day theme chosen at night waits for the day.
    await t.page.locator('.swatch', { hasText: '竹青' }).click()
    await t.page.waitForFunction(() => window.__app.settings.theme === 'zhuqing')
    await themeIs(t, 'ciqing')
    await system(false)
    await themeIs(t, 'zhuqing')
    await t.press('Escape')
    await t.app.evaluate(({ nativeTheme }) => { delete nativeTheme.shouldUseDarkColors })
    await t.cmd('theme', 'sujian')
    await t.cmd('colorMode', 'light')
    await themeIs(t, 'sujian')
  },
  'the text width follows the slider and keeps the place': async (t) => {
    await t.load(Array.from({ length: 80 }, (_, i) => `${i} ` + '一段足够长的文字，用来看宽度变化之后还在不在原来的地方。'.repeat(6)).join('\n\n'))
    const first = () => t.page.evaluate(() => { const top = document.getElementById('content').getBoundingClientRect().top; return [...document.querySelectorAll('#write > p')].find((p) => p.getBoundingClientRect().bottom > top).textContent.slice(0, 3) })
    const share = () => t.page.evaluate(() => document.getElementById('write').offsetWidth / document.getElementById('content').clientWidth)
    await t.page.evaluate(() => { document.getElementById('content').scrollTop = 3000 })
    const [line, own] = [await first(), await share()]
    await t.page.locator('#statusbar .status-item[title^="主题"]').click()
    const slider = t.page.locator('#text-width')
    // It starts where the lines are: taking that value over must not change them.
    const lines = () => t.page.evaluate(() => document.querySelector('#write > p').offsetWidth)
    const [wide, start] = [await lines(), await slider.inputValue()]
    await slider.fill(String(Number(start) + 1))
    await slider.fill(start)
    await t.page.waitForFunction((v) => window.__app.settings.textWidth === v, Number(start))
    assert.ok(Math.abs(await lines() - wide) <= 6, `${wide} became ${await lines()}`)
    await slider.fill('95')
    await t.page.waitForFunction(() => window.__app.settings.textWidth === 95)
    assert.ok(Math.abs(await share() - 0.95) < 0.01, String(await share()))
    assert.equal(await first(), line)
    await t.shot('text-width')
    await t.page.getByRole('button', { name: '按主题' }).click()
    await t.page.waitForFunction(() => window.__app.settings.textWidth === 0)
    assert.equal(await share(), own)
    assert.equal(await first(), line)
    await t.press('Escape')
    await t.cmd('textWidth', 100)
    await t.cmd('sourceMode')
    await t.page.waitForFunction(() => document.body.classList.contains('own-width') && document.querySelector('.source-mode .cm-content')?.offsetWidth > document.getElementById('source').clientWidth * 0.93)
    await t.cmd('sourceMode')
    await t.cmd('textWidth', 0)
    await t.page.waitForFunction(() => !document.body.classList.contains('own-width'))
  },
  'preferences show swatches and take on the theme': async (t) => {
    const [prefs] = await Promise.all([t.app.waitForEvent('window'), t.press('Control+,')])
    await prefs.getByText('外观', { exact: true }).click()
    await prefs.locator('#day-themes .swatch', { hasText: '薛涛笺' }).click()
    await themeIs(t, 'xuetao')
    await prefs.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(248, 230, 228)')
    assert.ok(await prefs.evaluate(() => [...document.querySelectorAll('.swatches')].every((x) => x.scrollWidth <= x.clientWidth)))
    await prefs.screenshot({ path: join(output, 'prefs-themes.png') })
    await prefs.locator('.mode-switch button', { hasText: '黑夜' }).click()
    await themeIs(t, 'ciqing')
    await prefs.waitForSelector('#night-themes .swatch[aria-checked=true]:has-text("磁青")')
    await prefs.locator('.mode-switch button', { hasText: '白天' }).click()
    await themeIs(t, 'xuetao')
    await prefs.locator('#pref-textWidth').selectOption('80')
    await t.page.waitForFunction(() => window.__app.settings.textWidth === 80)
    await prefs.locator('#pref-textWidth').selectOption('0')
    await prefs.locator('#pref-windowStyle').selectOption('classic')
    await prefs.close()
    const [win] = await Promise.all([t.app.waitForEvent('window'), t.cmd('newWindow')])
    await win.waitForFunction(() => window.__app)
    assert.equal(await win.locator('#titlebar').isVisible(), false)
    assert.equal(await win.evaluate(() => getComputedStyle(document.querySelector('.md-empty-doc'), '::before').content), '"从这里开始写"')
  }
})
