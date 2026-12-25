import { assert, suite } from './harness.mjs'

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="3000" height="600"><rect width="100%" height="100%" fill="teal"/></svg>'
const el = (t, q) => t.page.locator('#toolbox ' + q).first()
const button = (t, id, arg) => el(t, `[data-id="${id}"]${arg ? `[data-arg="${arg}"]` : ''}`)
const handle = (t, label) => el(t, `.tool-handle[aria-label="${label}"]`)
const settle = (t) => t.page.waitForTimeout(60)
const open = async (t, label) => { await handle(t, label).click(); await settle(t) }
/** The label of the group that is open. */
const opened = (t) => t.page.evaluate(() => { const all = [...document.querySelectorAll('.tool-body.open')]; return all.length ? all.map((b) => b.previousElementSibling.ariaLabel + (b.previousElementSibling.ariaExpanded === 'true' && b.checkVisibility() ? '' : '?')).join() : null })
const select = async (t, word) => {
  await t.caret(word)
  await t.page.evaluate((n) => { const { view } = window.__app.editor; const s = view.state.selection; view.dispatch(view.state.tr.setSelection(s.constructor.create(view.state.doc, s.from, s.from + n))) }, word.length)
  await settle(t)
}
const chosen = (t) => t.page.evaluate(() => { const { state } = window.__app.editor.view; return state.doc.textBetween(state.selection.from, state.selection.to) })
const inText = (t) => t.page.evaluate(() => !!document.activeElement.closest('#write'))
const size = async (t, w, h) => { await t.app.evaluate(({ BrowserWindow }, x) => BrowserWindow.getAllWindows()[0].setContentSize(...x), [w, h]); await t.page.waitForTimeout(200) }
const form = (t) => t.page.evaluate(() => { const b = document.querySelector('#toolbox'); return b.hidden ? null : b.classList.contains('strip') ? 'strip' : 'full' })

await suite('strip', { files: { 'a.md': 'x\n', 'big.svg': svg }, open: 'a.md', settings: { toolboxShown: true, toolboxOpen: false } }, {
  'is what stays of the toolbox when it is folded up': async (t) => {
    await size(t, 1100, 800)
    assert.equal(await form(t), 'strip')
    await el(t, '.tool-fold').click()
    assert.equal(await form(t), 'full')
    assert.equal(await t.page.evaluate(() => [...document.querySelectorAll('.tool-handle')].some((b) => b.checkVisibility())), false)
    await el(t, '.tool-fold').click()
    assert.equal(await form(t), 'strip')
    assert.equal(await t.page.locator('#toolbox').evaluate((b) => b.offsetWidth), 41)
    await el(t, '.tool-fold').click()
    assert.equal(await form(t), 'full')
    // The button below shows and hides it, as it was.
    const below = t.page.locator('#statusbar .status-item').last()
    const lit = () => below.evaluate((b) => b.classList.contains('on'))
    for (const as of ['full', 'strip']) {
      assert.deepEqual([await form(t), await lit()], [as, true])
      await below.click()
      assert.deepEqual([await form(t), await lit(), await t.page.evaluate(() => document.body.classList.contains('has-toolbox'))], [null, false, false])
      if (as === 'full') await below.click(); else await t.press('Control+Shift+b')
      assert.equal(await form(t), as)
      if (as === 'full') await el(t, '.tool-fold').click()
    }
    assert.ok(await inText(t))
    // Whoever asks for it gets it in the smallest window.
    await t.press('Control+Shift+b')
    await size(t, 330, 700)
    assert.equal(await form(t), null)
    await t.press('Control+Shift+b')
    assert.equal(await form(t), 'strip')
    await t.press('Control+Shift+b')
    await size(t, 1100, 800)
    await t.press('Control+Shift+b')
    assert.equal(await form(t), 'strip')
  },
  'one column, all of it in line': async (t) => {
    await t.load('text')
    await settle(t)
    const middle = await t.page.evaluate(() => [...document.querySelectorAll('#toolbox button')].filter((b) => b.checkVisibility()).map((b) => { const r = b.getBoundingClientRect(); return [b.dataset.id ?? b.className, r.left + r.width / 2, r.top] }))
    assert.ok(middle.length >= 17, String(middle.length))
    for (const [i, [id, x, y]] of middle.entries()) { assert.equal(x, middle[0][1], id); if (i) assert.ok(y > middle[i - 1][2], id) }
  },
  'buttons format the selection, which stays': async (t) => {
    await t.load('one word two')
    await select(t, 'word')
    for (const [id, sign] of [['strong', '**'], ['em', '*'], ['strike', '~~'], ['highlight', '=='], ['code', '`']]) {
      await button(t, id).click()
      await settle(t)
      assert.equal(await t.text(), `one ${sign}word${sign} two`)
      assert.equal(await button(t, id).getAttribute('aria-pressed'), 'true')
      await button(t, id).click()
      await settle(t)
    }
    assert.equal(await t.text(), 'one word two')
    assert.equal(await chosen(t), 'word')
    await button(t, 'align', 'center').click()
    assert.match(await t.text(), /^<div align="center">one word two<\/div>/)
  },
  'a group opens beside it and goes when it has been used': async (t) => {
    await t.load('one word two')
    await select(t, 'word')
    assert.equal(await handle(t, '段落样式').textContent(), '正文')
    await open(t, '段落样式')
    assert.equal(await opened(t), '段落样式')
    const [body, strip] = await t.page.evaluate(() => ['.tool-body.open', '#toolbox'].map((q) => { const { left, right, top, bottom } = document.querySelector(q).getBoundingClientRect(); return { left, right, top, bottom } }))
    assert.ok(body.right <= strip.left && body.right > strip.left - 12 && body.top >= 0 && body.bottom <= 800, JSON.stringify([body, strip]))
    await button(t, 'heading2').click()
    await settle(t)
    assert.equal(await opened(t), null)
    assert.equal(await t.text(), '## one word two')
    assert.equal(await handle(t, '段落样式').textContent(), 'H2')
    assert.equal(await chosen(t), 'word')
    // A second click on its button closes it, one on another button changes over.
    await open(t, '段落样式')
    await open(t, '插入')
    assert.equal(await opened(t), '插入')
    await open(t, '插入')
    assert.equal(await opened(t), null)
    await open(t, '插入')
    await button(t, 'hr').click()
    await settle(t)
    assert.equal(await opened(t), null)
    assert.match(await t.text(), /---/)
  },
  'colours and sizes': async (t) => {
    await t.load('one word two')
    await select(t, 'word')
    await open(t, '颜色与字号')
    await button(t, 'textColor', '#d0402b').click()
    await settle(t)
    assert.equal(await opened(t), null)
    assert.equal(await t.text(), 'one <span style="color:#d0402b">word</span> two')
    assert.equal(await el(t, '.tool-ink').evaluate((x) => getComputedStyle(x).borderBottomColor), 'rgb(208, 64, 43)')
    // Sizes are found by trying, so the group stays.
    await open(t, '颜色与字号')
    for (const n of ['110%', '125%']) { await t.page.locator('.tool-size button').last().click(); await settle(t); assert.equal(await t.page.locator('.tool-size output').textContent(), n) }
    assert.equal(await opened(t), '颜色与字号')
    await t.press('Escape')
    assert.equal(await opened(t), null)
    assert.equal(await chosen(t), 'word')
    await t.caret('two')
    await settle(t)
    assert.notEqual(await el(t, '.tool-ink').evaluate((x) => getComputedStyle(x).borderBottomColor), 'rgb(208, 64, 43)')
    // What is typed belongs to the text.
    await open(t, '颜色与字号')
    await t.type('X')
    assert.equal(await opened(t), null)
    assert.match(await t.text(), / Xtwo$/)
  },
  'a colour of your own goes to the words that were selected': async (t) => {
    await t.load('one two\n\nthree four')
    await select(t, 'one')
    await open(t, '颜色与字号')
    await t.page.evaluate(() => { const i = document.querySelector('.tool-custom input'); i.focus(); i.value = '#123456'; i.dispatchEvent(new Event('input')) })
    await t.page.locator('#write p').last().click()
    await t.page.evaluate(() => document.querySelector('.tool-custom input').dispatchEvent(new Event('change')))
    await settle(t)
    assert.equal(await t.text(), '<span style="color:#123456">one</span> two\n\nthree four')
    assert.equal(await opened(t), null)
    assert.ok(await inText(t))
  },
  'pictures and tables have their buttons when the caret is there': async (t) => {
    const there = async (label) => { await settle(t); return handle(t, label).isVisible() }
    await t.load('前面\n\n![](big.svg)\n\n| 甲 | 乙 |\n| --- | --- |\n| 丙 | 丁 |\n')
    await t.page.waitForTimeout(100)
    await t.caret('前面')
    assert.ok(await there('图片') && !await there('表格'))
    // Without a picture at the caret there is what concerns all of them.
    await open(t, '图片')
    assert.deepEqual(await t.page.evaluate(() => [...document.querySelectorAll('.tool-body.open button')].filter((b) => b.checkVisibility()).map((b) => b.textContent)), ['全部移到本文档的文件夹'])
    assert.equal((await t.asks(2, () => button(t, 'imagesGather').click())).message, '把 1 个图片和波形文件移到 asset/a？')
    assert.equal(await opened(t), null)
    const before = await handle(t, '插入').boundingBox()
    await t.page.locator('.md-image').click()
    assert.deepEqual(await handle(t, '插入').boundingBox(), before)
    await open(t, '图片')
    const slider = await t.page.locator('#image-width').boundingBox()
    const y = slider.y + slider.height / 2
    await t.page.mouse.move(slider.x + slider.width - 8, y)
    await t.page.mouse.down()
    await t.page.mouse.move(slider.x + slider.width / 2, y, { steps: 5 })
    await t.page.mouse.up()
    await t.page.waitForTimeout(100)
    assert.match(await t.text(), /<img src="big.svg" alt="" width="5\d%" \/>/)
    assert.equal(await opened(t), '图片')
    // It goes when the caret leaves the picture.
    await t.caret('前面')
    await settle(t)
    assert.equal(await opened(t), null)
    await t.caret('丁')
    assert.ok(await there('表格'))
    await open(t, '表格')
    await button(t, 'tableRowBelow').click()
    await button(t, 'tableRowBelow').click()
    assert.equal(await opened(t), '表格')
    assert.equal((await t.text()).match(/^\|/gm).length, 5)
    await t.page.locator('#write p').first().click()
    assert.equal(await opened(t), null)
  },
  'notes, proofreading and boxes are at hand': async (t) => {
    await t.load('一段话\n')
    await t.caret('一段')
    await settle(t)
    assert.ok(await button(t, 'remark').isVisible() && await button(t, 'proofread').isVisible())
    assert.equal(await button(t, 'remark').evaluate((b) => b.offsetWidth), 30)
    assert.ok(!await handle(t, '提示框的种类').isVisible())
    await button(t, 'alert').click()
    await settle(t)
    await open(t, '提示框的种类')
    await button(t, 'alert', 'tip').click()
    await settle(t)
    assert.equal(await opened(t), null)
    assert.match(await t.text(), /^> \[!TIP\]\n> 一段话/)
  },
  'by keyboard': async (t) => {
    await t.load('text')
    await handle(t, '段落样式').focus()
    await t.press('Enter')
    assert.equal(await t.page.evaluate(() => document.activeElement.dataset.id), 'paragraph')
    await t.press('ArrowRight', 'ArrowRight')
    assert.equal(await t.page.evaluate(() => document.activeElement.dataset.id), 'heading2')
    await t.press('Escape')
    assert.equal(await opened(t), null)
    assert.ok(await inText(t))
    // Buttons that only the whole toolbox has are passed over.
    await button(t, 'code').focus()
    await t.press('ArrowDown')
    assert.equal(await t.page.evaluate(() => document.activeElement.dataset.id), 'clearFormat')
    await handle(t, '颜色与字号').focus()
    await t.press('Enter', 'Tab', 'Tab')
    assert.equal(await opened(t), '颜色与字号')
    await button(t, 'strong').focus()
    assert.equal(await opened(t), null)
    await t.press('Escape')
  },
  'in source mode': async (t) => {
    await t.load('one two\n')
    await t.cmd('sourceMode')
    await settle(t)
    assert.ok(await handle(t, '段落样式').isDisabled() && !await handle(t, '颜色与字号').isDisabled())
    await t.page.evaluate(() => window.__app.editor.source.dispatch({ selection: { anchor: 0, head: 3 } }))
    await open(t, '颜色与字号')
    await button(t, 'textColor', '#d0402b').click()
    assert.equal(await t.text(), '<span style="color:#d0402b">one</span> two\n')
    await open(t, '颜色与字号')
    await t.cmd('sourceMode')
  },
  'in small windows': async (t) => {
    await t.load('| 甲 | 乙 |\n| --- | --- |\n| 丙 | 丁 |\n')
    await t.caret('丁')
    const more = () => el(t, '.tool-scroll').evaluate((x) => getComputedStyle(x, '::after').opacity)
    assert.equal(await more(), '0')
    await size(t, 700, 320)
    assert.equal(await more(), '1')
    await handle(t, '表格').scrollIntoViewIfNeeded()
    await t.page.waitForTimeout(100)
    assert.equal(await more(), '0')
    for (const label of ['表格', '插入', '颜色与字号']) {
      await handle(t, label).scrollIntoViewIfNeeded()
      await t.page.waitForTimeout(100)
      await open(t, label)
      const box = await t.page.locator('.tool-body.open').boundingBox()
      assert.ok(box.y >= 0 && box.y + box.height <= 320 && box.x > 0, label + JSON.stringify(box))
    }
    await size(t, 700, 330)
    assert.equal(await opened(t), null)
    await t.page.evaluate(() => { window.__app.toolboxWanted = false; window.__app.patch({ toolboxOpen: true }) })
    await size(t, 560, 700)
    assert.equal(await form(t), 'strip')
    // Next to the side bar the text needs all there is.
    await t.page.evaluate(() => window.__app.patch({ sidebarVisible: true }))
    await size(t, 500, 700)
    assert.equal(await form(t), null)
    assert.equal(await t.page.evaluate(() => document.documentElement.scrollWidth), 500)
    await t.page.evaluate(() => window.__app.patch({ sidebarVisible: false }))
    await size(t, 1100, 800)
    assert.equal(await form(t), 'full')
  }
})
