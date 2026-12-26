import { assert, suite } from './harness.mjs'

const svg = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="teal"/></svg>`
const button = (t, id, arg) => t.page.locator(`#toolbox [data-id="${id}"]${arg ? `[data-arg="${arg}"]` : ''}`).first()
const press = async (t, id, arg) => { await button(t, id, arg).click(); await t.page.waitForTimeout(50) }
/** The buttons are brought up to date once per frame, and a busy computer draws few of them. */
const pressed = async (t, id, arg) => { await t.page.waitForTimeout(40); await t.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); return await button(t, id, arg).getAttribute('aria-pressed') === 'true' }
const select = async (t, word) => {
  await t.caret(word)
  await t.page.evaluate((n) => { const { view } = window.__app.editor; const s = view.state.selection; view.dispatch(view.state.tr.setSelection(s.constructor.create(view.state.doc, s.from, s.from + n))) }, word.length)
}
const chosen = (t) => t.page.evaluate(() => { const { state } = window.__app.editor.view; return state.doc.textBetween(state.selection.from, state.selection.to) })
const inText = (t) => t.page.evaluate(() => !!document.activeElement.closest('#write'))
const slide = async (t, share) => {
  const box = await t.page.locator('#image-width').boundingBox()
  const x = (p) => box.x + 8 + (box.width - 16) * (p - 5) / 95
  const now = Number(await t.page.locator('#image-width').inputValue())
  await t.page.mouse.move(x(now), box.y + box.height / 2)
  await t.page.mouse.down()
  await t.page.mouse.move(x((now + share) / 2), box.y + box.height / 2, { steps: 4 })
  await t.page.mouse.move(x(share), box.y + box.height / 2, { steps: 4 })
  return async () => { await t.page.mouse.up(); await t.page.waitForTimeout(80) }
}

/** A drawing on white, as programs export it. */
const drawing = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="100%" height="100%" fill="#fff"/><path d="M20 180H380M20 180V20M20 160L120 90 220 120 380 30" stroke="#234" fill="none"/></svg>'
await suite('toolbox', { files: { '其他/第二篇.md': '# 第二篇\n', 'chart.svg': drawing, 'a.md': 'x\n', 'big.svg': svg(3000, 600), 'small.svg': svg(200, 100) }, open: 'a.md', settings: { toolboxShown: true } }, {
  'buttons format the selection, which stays': async (t) => {
    await t.load('one word two')
    await select(t, 'word')
    for (const [id, open, close] of [['strong', '**', '**'], ['em', '*', '*'], ['underline', '<u>', '</u>'], ['strike', '~~', '~~'], ['highlight', '==', '=='], ['superscript', '<sup>', '</sup>'], ['code', '`', '`']]) {
      assert.equal(await pressed(t, id), false, id)
      await press(t, id)
      assert.equal(await t.text(), `one ${open}word${close} two`)
      assert.equal(await chosen(t), 'word')
      assert.ok(await pressed(t, id), id)
      assert.ok(await inText(t))
      await press(t, id)
      assert.equal(await t.text(), 'one word two')
    }
  },
  'colour and size': async (t) => {
    await t.load('one word two')
    await select(t, 'word')
    await press(t, 'textColor', '#d0402b')
    assert.equal(await t.text(), 'one <span style="color:#d0402b">word</span> two')
    assert.ok(await pressed(t, 'textColor', '#d0402b'))
    await press(t, 'textColor', '#3a76d2')
    assert.equal(await t.text(), 'one <span style="color:#3a76d2">word</span> two')
    await t.page.locator('.tool-size button').last().click()
    assert.equal(await t.text(), 'one <span style="color:#3a76d2; font-size:110%;">word</span> two')
    await t.page.waitForTimeout(40)
    assert.equal(await t.page.locator('.tool-size output').textContent(), '110%')
    assert.equal(await t.page.evaluate(() => getComputedStyle(document.querySelector('#write span[style*="font-size"]')).color), 'rgb(58, 118, 210)')
    await press(t, 'textColor')
    await t.page.locator('.tool-size button').first().click()
    assert.equal(await t.text(), 'one word two')
    await t.press('Control+z')
    assert.equal(await t.text(), 'one <span style="font-size:110%">word</span> two')
    // Several paragraphs at once, with a caret only, and a colour of the user's own.
    await t.load('one\n\n# two\n\n- three')
    await t.press('Control+a')
    await press(t, 'textColor', '#2f8a4c')
    const green = (s) => `<span style="color:#2f8a4c">${s}</span>`
    assert.equal(await t.text(), `${green('one')}\n\n# ${green('two')}\n\n- ${green('three')}`)
    await press(t, 'textColor')
    assert.equal(await t.text(), 'one\n\n# two\n\n- three')
    await t.load('one word two')
    await t.caret('word', 2)
    await t.page.evaluate(() => { const i = document.querySelector('.tool-custom input'); i.focus(); i.value = '#123456'; i.dispatchEvent(new Event('input')); i.dispatchEvent(new Event('change')) })
    assert.equal(await t.text(), 'one <span style="color:#123456">word</span> two')
    await t.type('X')
    assert.equal(await t.text(), 'one <span style="color:#123456">woXrd</span> two')
  },
  'blocks and headings': async (t) => {
    await t.load('one')
    await press(t, 'heading2')
    assert.equal(await t.text(), '## one')
    assert.ok(await pressed(t, 'heading2'))
    await press(t, 'paragraph')
    await press(t, 'bulletList')
    assert.equal(await t.text(), '- one')
    assert.ok(await pressed(t, 'bulletList'))
    await press(t, 'bulletList')
    await press(t, 'quote')
    assert.equal(await t.text(), '> one')
    await press(t, 'quote')
    assert.equal(await t.text(), 'one')
  },
  'alignment is written so that Markdown goes on working': async (t) => {
    const align = async (md, at, value, all) => { await t.load(md); if (at) await t.caret(at); if (all) await t.press('Control+a'); await press(t, 'align', value); return t.text() }
    assert.equal(await align('one\n\ntwo\n', 'one', 'center'), '<div align="center">one</div>\n\ntwo\n')
    assert.ok(await pressed(t, 'align', 'center'))
    await press(t, 'align', 'center')
    assert.equal(await t.text(), 'one\n\ntwo\n')
    assert.ok(await pressed(t, 'align', 'left'))
    assert.equal(await align('**one** two\n', 'two', 'right'), '<div align="right">\n\n**one** two\n\n</div>\n')
    assert.equal(await align('# Title\n\ntext\n', 'Title', 'center'), '<div align="center">\n\n# Title\n\n</div>\n\ntext\n')
    assert.equal(await align('one\n\ntwo\n\nthree\n', null, 'center', true), '<div align="center">\n\none\n\ntwo\n\nthree\n\n</div>\n')
    // One of several goes back to the left; the others stay, and one step takes it back.
    await t.caret('two')
    await press(t, 'align', 'left')
    assert.equal(await t.text(), '<div align="center">one</div>\n\ntwo\n\n<div align="center">three</div>\n')
    await t.type('X')
    assert.match(await t.text(), /\n\nXtwo\n\n/)
    await t.press('Control+z', 'Control+z')
    assert.equal(await t.text(), '<div align="center">\n\none\n\ntwo\n\nthree\n\n</div>\n')
    assert.equal(await align('![pic](small.svg)\n', 'pic', 'center'), '<div align="center"><img src="small.svg" alt="pic" /></div>\n')
    await press(t, 'align', 'left')
    assert.equal(await t.text(), '![pic](small.svg)\n')
    assert.equal(await align('- one\n- two\n', 'two', 'center'), '- one\n- <div align="center">two</div>\n')
    assert.match(await align('| a | b |\n| --- | --- |\n| c | d |\n', 'd', 'right'), /\| --- \| +-+: \|/)
    assert.ok(await pressed(t, 'align', 'right'))
  },
  'alignment takes what is meant and nothing else': async (t) => {
    const align = async (md, from, to, value) => {
      await t.load(md)
      if (from) await t.page.evaluate(([a, b]) => { const { view } = window.__app.editor; const find = (w) => { let at = 0; view.state.doc.descendants((x, p) => { if (!at && x.isTextblock && x.textContent.includes(w)) at = p + 1 + x.textContent.indexOf(w) }); return at }; const T = Object.getPrototypeOf(view.state.selection).constructor; view.dispatch(view.state.tr.setSelection(view.state.selection.constructor.between(view.state.doc.resolve(find(a)), view.state.doc.resolve(find(b) + b.length)))) }, [from, to])
      else await t.press('Control+a')
      await t.page.waitForTimeout(40)
      await press(t, 'align', value)
      return t.text()
    }
    // A table at the end does not make it a matter of columns.
    assert.match(await align('# Title\n\ntext\n\n| a | b |\n| --- | --- |\n| c | d |\n', null, null, 'center'), /^<div align="center">\n\n# Title\n\ntext\n\n<\/div>\n\n\| a \| b \|\n\| --- \| --- \|/)
    // What was centred and cannot be by itself stays so.
    assert.equal(await align('<div align="center">\n\n# Title\n\n| a | b |\n| --- | --- |\n| c | d |\n\n</div>\n\ntext\n', null, null, 'center'), '<div align="center">\n\n# Title\n\n| a   | b   |\n| --- | --- |\n| c   | d   |\n\ntext\n\n</div>\n')
    // Neighbours in the same block are left alone.
    assert.equal(await align('p0\n\n<div align="center">\n\np1\n\np2\n\n</div>\n', 'p0', 'p1', 'right'), '<div align="right">\n\np0\n\np1\n\n</div>\n\n<div align="center">p2</div>\n')
    // A list in the middle goes back as a whole.
    const list = '<div align="center">\n\n- one\n- two\n\n</div>\n'
    assert.equal(await align(list, 'two', 'two', 'center'), '- one\n- two\n')
    assert.equal(await align(list, 'two', 'two', 'left'), '- one\n- two\n')
    assert.equal(await align('- [ ] a\n- [ ] b\n', 'b', 'b', 'center'), '- [ ] a\n- [ ]\n  <div align="center">b</div>\n')
  },
  'keys at the edges of aligned text': async (t) => {
    await t.load('- one\n- <div align="center">two</div>\n')
    await t.caret('two', 3)
    await t.press('Enter', 'Enter')
    await t.type('three')
    assert.match(await t.text(), /^- one\n+- <div align="center">two<\/div>\n+  three\n$/)
    await t.load('- one\n\n<div align="center">two</div>\n')
    await t.caret('two')
    await t.press('Backspace')
    assert.equal(await t.text(), '- one\n\ntwo\n')
    await t.load('<div align="center">center</div>\n')
    await t.caret('center', 6)
    await t.cmd('sourceMode')
    await t.page.keyboard.type('X')
    assert.equal(await t.text(), '<div align="center">centerX</div>\n')
    await t.cmd('sourceMode')
  },
  'aligned text of others is kept as it is and can be edited': async (t) => {
    const md = '<p align="center">\n  <img src="small.svg" width="100">\n</p>\n\n<center>图 1</center>\n\n<div align="center">\n\n**粗** 字\n\n</div>\n\n<div align="center" class="k">x</div>\n'
    await t.load(md)
    assert.equal(await t.text(), md)
    assert.equal(await t.page.locator('#write > .md-align').count(), 3)
    await t.caret('图 1', 3)
    await t.type('0')
    assert.equal(await t.text(), md.replace('图 1', '图 10'))
    await t.caret('字', 1)
    await t.press('Enter')
    await t.type('下一行')
    assert.ok((await t.text()).includes('**粗** 字\n\n下一行\n\n</div>'))
    await t.press('Enter', 'Enter')
    await t.type('外面')
    assert.ok((await t.text()).includes('下一行\n\n</div>\n\n外面\n\n<div'))
  },
  'the slider sizes the picture, in one step': async (t) => {
    await t.load('前面\n\n![](big.svg)\n\n后面\n')
    await t.page.waitForTimeout(100)
    await t.page.locator('.md-image').click()
    await t.page.waitForTimeout(60)
    assert.equal(await t.page.locator('#image-width').inputValue(), '100')
    const width = () => t.page.evaluate(() => document.querySelector('.md-image img').getBoundingClientRect().width)
    const full = await width()
    const release = await slide(t, 40)
    assert.equal(await t.text(), '前面\n\n![](big.svg)\n\n后面\n')
    const chosenWidth = Number(await t.page.locator('#image-width').inputValue())
    assert.ok(Math.abs(chosenWidth - 40) <= 2, `slider at ${chosenWidth}`)
    assert.ok(Math.abs(await width() - full * chosenWidth / 100) < 1)
    await release()
    assert.equal(await t.text(), `前面\n\n<img src="big.svg" alt="" width="${chosenWidth}%" />\n\n后面\n`)
    assert.ok(Math.abs(await width() - full * chosenWidth / 100) < 1)
    assert.ok(await inText(t))
    await t.press('Control+z')
    assert.equal(await t.text(), '前面\n\n![](big.svg)\n\n后面\n')
    await t.press('Control+y')
    await t.page.locator('.tool-links button').first().click()
    assert.equal(await t.text(), '前面\n\n![](big.svg)\n\n后面\n')
    // With the keys, the focus stays on the slider.
    await t.page.locator('#image-width').focus()
    await t.press('ArrowLeft', 'ArrowLeft')
    assert.match(await t.text(), /width="98%"/)
    assert.ok(await t.page.evaluate(() => document.activeElement.id === 'image-width'))
    await t.press('Escape')
    assert.ok(await inText(t))
  },
  'pictures in cells take pixels, centred ones stay HTML': async (t) => {
    await t.load('| a | b |\n| --- | --- |\n| ![](small.svg) | d |\n')
    await t.page.waitForTimeout(100)
    await t.page.locator('.md-image').click()
    await t.cmd('imageWidth', 50)
    const room = await t.page.evaluate(() => { const w = document.querySelector('#write'); const s = getComputedStyle(w); return w.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) })
    assert.ok((await t.text()).includes(`<img src="small.svg" alt="" width="${Math.round(room / 2)}" />`), await t.text())
    await t.load('<div align="center"><img src="small.svg" width="30%" /></div>\n')
    await t.page.waitForTimeout(60)
    await t.page.locator('.md-image').click()
    await t.cmd('imageWidth', 0)
    assert.equal(await t.text(), '<div align="center"><img src="small.svg" /></div>\n')
  },
  'the slider can be let go where it was taken, and cancelled': async (t) => {
    const md = 'x\n\n<img src="small.svg" width="50%" height="300" />\n'
    await t.load(md)
    await t.page.waitForTimeout(80)
    await t.page.locator('.md-image').click()
    await t.page.waitForTimeout(60)
    const size = () => t.page.evaluate(() => { const r = document.querySelector('.md-image img').getBoundingClientRect(); return [r.width, r.height] })
    const before = await size()
    const box = await t.page.locator('#image-width').boundingBox()
    const x = (p) => box.x + 8 + (box.width - 16) * (p - 5) / 95
    const y = box.y + box.height / 2
    await t.page.mouse.move(x(50), y)
    await t.page.mouse.down()
    const start = Number(await t.page.locator('#image-width').inputValue())
    await t.page.mouse.move(x(70), y, { steps: 3 })
    assert.notDeepEqual(await size(), before)
    await t.page.mouse.move(x(50), y, { steps: 3 })
    await t.page.mouse.up()
    await t.page.waitForTimeout(60)
    if (start === 50) assert.deepEqual(await size(), before)
    assert.ok(await inText(t))
    await t.load(md)
    await t.page.waitForTimeout(80)
    await t.page.locator('.md-image').click()
    await t.page.waitForTimeout(60)
    const release = await slide(t, 80)
    await t.press('Escape')
    assert.deepEqual(await size(), before)
    await t.page.mouse.move(x(30), y, { steps: 3 })
    await release()
    assert.equal(await t.text(), md)
    assert.deepEqual(await size(), before)
    assert.ok(await inText(t))
    // Undone, the slider shows what holds again.
    await t.page.locator('#image-width').focus()
    await t.press('ArrowLeft')
    await t.page.waitForTimeout(80)
    assert.equal(await t.page.locator('.tool-slider output').textContent(), '49%')
    await t.press('Control+z')
    await t.page.waitForTimeout(120)
    assert.equal(await t.page.locator('.tool-slider output').textContent(), '50%')
  },
  'a colour of your own goes to the words that were selected': async (t) => {
    const mix = (c) => t.page.evaluate((v) => { const i = document.querySelector('.tool-custom input'); i.focus(); i.value = v; i.dispatchEvent(new Event('input')) }, c)
    await t.load('one two three\n\nfour five six')
    await select(t, 'one')
    await mix('#123456')
    // The click that closes the palette comes before the change is reported.
    await t.page.locator('#write p').last().click()
    await t.page.evaluate(() => document.querySelector('.tool-custom input').dispatchEvent(new Event('change')))
    assert.equal(await t.text(), '<span style="color:#123456">one</span> two three\n\nfour five six')
    // It has a button of its own from then on.
    await select(t, 'five')
    await press(t, 'textColor', '#123456')
    assert.match(await t.text(), /four <span style="color:#123456">five<\/span> six/)
    await t.load('<span style="color:blue">one</span>')
    await t.caret('one', 1)
    await t.page.waitForTimeout(60)
    assert.equal(await t.page.locator('.tool-custom input').inputValue(), '#0000ff')
    // Letters are for the text, wherever the focus is.
    await t.page.locator('.tool-custom input').focus()
    await t.page.keyboard.type('X')
    assert.equal(await t.text(), '<span style="color:blue">oXne</span>')
    await t.page.locator('#statusbar .status-item').last().click()
    await t.page.keyboard.type('Y')
    assert.equal(await t.text(), '<span style="color:blue">oXYne</span>')
    await t.press('Control+Shift+b')
  },
  'formats what is typed next where no word is': async (t) => {
    await t.load('')
    await press(t, 'textColor', '#d0402b')
    await t.type('abc')
    assert.equal(await t.text(), '<span style="color:#d0402b">abc</span>\n')
    await t.load('')
    await t.page.locator('.tool-size button').last().click()
    await t.page.waitForTimeout(40)
    await press(t, 'textColor', '#d0402b')
    await t.page.locator('.tool-size button').first().click()
    await press(t, 'textColor')
    assert.equal((await t.text()).trim(), '')
  },
  'shows what holds for all that is selected': async (t) => {
    await t.load('<div align="center">\n\n**one**\n\n**two**\n\n</div>\n')
    await t.press('Control+a')
    assert.ok(await pressed(t, 'align', 'center') && await pressed(t, 'strong') && !await pressed(t, 'em'))
    await press(t, 'strong')
    assert.equal(await t.text(), '<div align="center">\n\none\n\ntwo\n\n</div>\n')
    await t.load('- one\n- two\n')
    await t.press('Control+a')
    assert.ok(await pressed(t, 'bulletList'))
    for (const size of ['110%', '125%']) { await t.page.locator('.tool-size button').last().click(); await t.page.waitForTimeout(40); assert.equal(await t.page.locator('.tool-size output').textContent(), size) }
    assert.equal(await t.text(), '- <span style="font-size:125%">one</span>\n- <span style="font-size:125%">two</span>\n')
    // Formatting others wrote as HTML goes with the same button.
    await t.load('<b>word</b> <i>x</i>')
    await t.caret('word', 2)
    assert.ok(await pressed(t, 'strong'))
    await press(t, 'strong')
    assert.equal(await t.text(), 'word <i>x</i>')
    // A size in pixels is measured against the text around it, and the steps go in the right direction.
    await t.load('# <span style="font-size:1px">Title</span>')
    await t.caret('Title', 1)
    await t.page.waitForTimeout(60)
    assert.ok(await t.page.locator('.tool-size button').first().isDisabled())
  },
  'colour holds for bold words in every theme': async (t) => {
    for (const theme of ['night', 'dengxia', 'sujian']) {
      await t.page.evaluate((x) => window.__app.patch({ theme: x }), theme)
      await t.page.waitForTimeout(150)
      await t.load('<span style="color:#ff0000">a **b** *c* [d](u)</span>\n\nx')
      assert.deepEqual(await t.page.evaluate(() => [...document.querySelectorAll('#write p:first-child :is(strong, em, a)')].map((e) => getComputedStyle(e).color)), Array(3).fill('rgb(255, 0, 0)'), theme)
    }
    await t.page.evaluate(() => window.__app.patch({ theme: 'sujian' }))
  },
  'source mode takes colours away and leaves signs of lists alone': async (t) => {
    await t.load('- one two\n\n**a** b\n')
    await t.cmd('sourceMode')
    const all = (from, to) => t.page.evaluate(([a, b]) => { const cm = window.__app.editor.source; cm.dispatch({ selection: { anchor: a, head: b } }) }, [from, to])
    await all(0, 9)
    await press(t, 'textColor', '#d0402b')
    await press(t, 'strong')
    assert.match(await t.text(), /^- (?:\*\*<span style="color:#d0402b">one two<\/span>\*\*|<span style="color:#d0402b">\*\*one two\*\*<\/span>)\n/)
    await press(t, 'textColor')
    await press(t, 'strong')
    assert.match(await t.text(), /^- one two\n/)
    await all(13, 14)
    await press(t, 'em')
    assert.match(await t.text(), /\n\*{3}a\*{3} b\n$/)
    await press(t, 'em')
    assert.match(await t.text(), /\n\*\*a\*\* b\n$/)
    await t.cmd('sourceMode')
  },
  'only what applies can be pressed': async (t) => {
    await t.load('text\n\n```js\nlet a = 1\n```\n')
    await t.caret('let a')
    await t.page.waitForTimeout(60)
    assert.ok(await button(t, 'strong').isDisabled())
    assert.ok(await button(t, 'align', 'center').isDisabled())
    await t.caret('text')
    await t.page.waitForTimeout(60)
    assert.ok(!await button(t, 'strong').isDisabled())
    assert.ok(await button(t, 'indent').isDisabled())
    await t.cmd('sourceMode')
    await t.page.waitForTimeout(60)
    assert.ok(await button(t, 'align', 'center').isDisabled())
    await t.page.evaluate(() => { const cm = window.__app.editor.source; cm.dispatch({ selection: { anchor: 0, head: 4 } }) })
    await press(t, 'textColor', '#d0402b')
    assert.match(await t.text(), /^<span style="color:#d0402b">text<\/span>/)
    await t.cmd('sourceMode')
  },
  'opens and closes, and leaves narrow windows alone': async (t) => {
    const shown = () => t.page.locator('#toolbox').isVisible()
    const size = async (w) => { await t.app.evaluate(({ BrowserWindow }, x) => BrowserWindow.getAllWindows()[0].setContentSize(x, 700), w); await t.page.waitForTimeout(200) }
    await size(1100)
    assert.ok(await shown())
    await t.page.locator('#statusbar .status-item').last().click()
    assert.ok(!await shown())
    await t.press('Control+Shift+b')
    assert.ok(await shown())
    await t.press('Control+Shift+b')
    await t.page.waitForTimeout(100)
    assert.equal(await t.page.evaluate(() => window.__app.settings.toolboxShown), false)
    await t.press('Control+Shift+b')
    await t.page.evaluate(() => { window.__app.toolboxWanted = false })
    const whole = () => t.page.locator('#toolbox:not(.strip)').isVisible()
    await size(560)
    assert.ok(await shown() && !await whole())
    await t.page.locator('.tool-fold').click()
    assert.ok(await whole())
    // It stays inside the window, whatever the side bar takes.
    for (const sidebar of [false, true]) {
      await t.page.evaluate((v) => window.__app.patch({ sidebarVisible: v }), sidebar)
      await size(500)
      const box = await t.page.locator('#toolbox').boundingBox()
      assert.ok(await whole() && Math.abs(box.x + box.width - 500) < 1, JSON.stringify(box))
      assert.equal(await t.page.evaluate(() => document.documentElement.scrollWidth), 500)
    }
    await t.page.evaluate(() => window.__app.patch({ sidebarVisible: false }))
    await size(1100)
    assert.ok(await shown())
  },
  'notes and proofreading': async (t) => {
    await t.load('# 题\n\n一句话。\n')
    await t.caret('句话')
    await press(t, 'remark')
    await t.type('要核对')
    await t.press('Enter')
    await t.page.waitForTimeout(60)
    assert.match(await t.text(), /^一<!-- 要核对 -->句话。$/m)
    // Source mode has both.
    await t.cmd('sourceMode')
    await t.page.waitForTimeout(60)
    assert.ok(!await button(t, 'remark').isDisabled() && await button(t, 'docLink').isDisabled())
    await press(t, 'proofread')
    await t.page.waitForSelector('.proof-list, #sidebar [class*=proof]')
    assert.equal(await t.page.evaluate(() => window.__app.settings.sidebarVisible && !window.__app.editor.source), true)
    await t.cmd('toggleSidebar')
  },
  'boxes of each kind, and out of them again': async (t) => {
    const kinds = () => t.page.locator('#toolbox .tool-alerts').isVisible()
    await t.load('一段\n\n另一段\n')
    await t.caret('一段')
    await t.page.waitForTimeout(60)
    assert.ok(!await kinds())
    await press(t, 'alert')
    assert.equal(await t.text(), '> [!NOTE]\n> 一段\n\n另一段\n')
    assert.ok(await kinds() && await pressed(t, 'alert') && await pressed(t, 'alert', 'note') && !await pressed(t, 'quote'))
    await press(t, 'alert', 'warning')
    assert.equal(await t.text(), '> [!WARNING]\n> 一段\n\n另一段\n')
    // The one that is pressed stays so.
    await press(t, 'alert', 'warning')
    assert.ok(await pressed(t, 'alert', 'warning'))
    await press(t, 'quote')
    assert.equal(await t.text(), '> 一段\n\n另一段\n')
    assert.ok(!await kinds() && await pressed(t, 'quote'))
    await press(t, 'alert')
    await press(t, 'alert')
    assert.equal(await t.text(), '一段\n\n另一段\n')
  },
  'the caption of a picture is written beside it': async (t) => {
    const field = t.page.locator('#image-words')
    const at = async (i) => { await t.page.locator('.md-image').nth(i).click(); await t.page.waitForTimeout(80) }
    await t.load('![chart](chart.svg)\n\n![](small.svg "题目")\n\n<img src="big.svg" alt="老的 &amp; 旧的" width="30%" />\n\n末尾\n')
    await t.page.waitForTimeout(150)
    // The name of a file is no caption.
    await at(0)
    assert.equal(await field.inputValue(), '')
    await field.click()
    await t.type('增益 [dB] 随温度')
    assert.match(await t.text(), /^!\[chart\]/)
    await t.press('Enter')
    assert.match(await t.text(), /^!\[增益 \\\[dB\\\] 随温度\]\(chart\.svg\)$/m)
    assert.ok(await inText(t))
    await at(0)
    assert.equal(await field.inputValue(), '增益 [dB] 随温度')
    assert.match(await t.page.evaluate(() => document.querySelector('.md-image').closest('p').textContent + getComputedStyle(document.querySelector('.md-image'), '::after').content), /增益 \[dB\] 随温度/)
    // A click on another picture ends it, and each keeps its own.
    await field.click()
    await field.fill('第一张')
    await at(1)
    assert.match(await t.text(), /^!\[第一张\]\(chart\.svg\)\n\n!\[\]\(small\.svg "题目"\)$/m)
    assert.equal(await field.inputValue(), '')
    await field.click()
    await t.type('不要了')
    await t.press('Escape')
    assert.equal(await field.inputValue(), '')
    assert.ok(await inText(t))
    // Saving takes along what has been typed.
    await at(2)
    assert.equal(await field.inputValue(), '老的 & 旧的')
    await field.fill('a < b & "c"')
    await t.press('Control+s')
    assert.match(await t.text(), /<img src="big\.svg" alt="a &lt; b & &quot;c&quot;" width="30%" \/>/)
    await at(2)
    assert.equal(await field.inputValue(), 'a < b & "c"')
    // One step for undoing.
    await t.cmd('undo')
    assert.match(await t.text(), /alt="老的 &amp; 旧的"/)
  },
  'a picture is taken off the paper and put back': async (t) => {
    await t.load('![图样](chart.svg)\n\n末尾\n')
    await t.page.waitForSelector('.md-image.md-on-paper')
    await t.page.locator('.md-image').click()
    assert.ok(await pressed(t, 'imageOnPaper'))
    await press(t, 'imageOnPaper')
    assert.match(await t.text(), /mix-blend-mode: ?normal/)
    assert.ok(!await pressed(t, 'imageOnPaper'))
    await press(t, 'imageOnPaper')
    assert.equal(await t.text(), '![图样](chart.svg)\n\n末尾\n')
  },
  'links to documents, and to figures and formulas, ask for which': async (t) => {
    const list = () => t.page.waitForSelector('.md-suggest:not([hidden])').then((x) => x.innerText())
    await t.load('见  一节。\n\n$$\nx=1 \\label{eq:one}\n$$\n')
    await t.caret('见 ', 2)
    await press(t, 'docLink')
    const docs = await list()
    assert.ok(docs.includes('第二篇') && !docs.includes('x=1'), docs)
    await t.press('Enter')
    assert.match(await t.text(), /^见 \[第二篇\]\([^)]*第二篇\.md\) 一节。$/m)
    await t.caret('节。', 2)
    await press(t, 'formulaRef')
    const places = await list()
    assert.ok(places.includes('式 (1)') && places.includes('x=1') && !places.includes('第二篇'), places)
    await t.press('Enter')
    assert.match(await t.text(), /一节。\[式 \(1\)\]\(#eq-eq-one\)$/m)
    // Two brackets typed by hand offer both again.
    await t.type('，[[')
    const both = await list()
    assert.ok(both.includes('式 (1)') && both.includes('第二篇'), both)
    await t.press('Escape')
    // With nothing to refer to it says what can be.
    await t.load('没有公式\n')
    await t.caret('没有')
    await press(t, 'formulaRef')
    assert.match(await t.page.textContent('.md-toast'), /还没有可以引用的/)
    assert.equal(await t.text(), '没有公式\n')
  },
  'the colour mixed last comes in one step': async (t) => {
    await t.page.evaluate(() => localStorage.setItem('last-colour', '#123456'))
    await t.load('one two\n')
    await select(t, 'one')
    await t.page.waitForTimeout(60)
    await press(t, 'textColor', '#123456')
    assert.equal(await t.text(), '<span style="color:#123456">one</span> two\n')
    await t.cmd('undo')
    assert.equal(await t.text(), 'one two\n')
    await t.page.evaluate(() => localStorage.removeItem('last-colour'))
  },
  'arrow keys lead through a group': async (t) => {
    await t.load('text')
    await button(t, 'strong').focus()
    await t.press('ArrowRight', 'ArrowRight')
    assert.equal(await t.page.evaluate(() => document.activeElement.dataset.id), 'underline')
    await t.press('Escape')
    assert.ok(await inText(t))
  },
  'the menu of a picture aligns and sizes it': async (t) => {
    await t.app.evaluate(({ Menu }) => {
      Menu.prototype.popup = function (o) {
        const find = (menu, label) => menu.items.reduce((hit, i) => hit ?? (i.label === label ? i : i.submenu ? find(i.submenu, label) : undefined), undefined)
        const item = find(this, globalThis.__choose)
        globalThis.__checked = item?.checked
        item?.click()
        o.callback?.()
      }
    })
    const choose = async (label) => {
      await t.app.evaluate((_e, l) => { globalThis.__choose = l }, label)
      await t.page.locator('.md-image').click({ button: 'right' })
      await t.page.waitForTimeout(250)
      return t.app.evaluate(() => globalThis.__checked)
    }
    await t.load('前面\n\n![](big.svg)\n\n后面\n')
    await t.page.waitForTimeout(100)
    await choose('居中')
    assert.equal(await t.text(), '前面\n\n<div align="center"><img src="big.svg" alt="" /></div>\n\n后面\n')
    assert.equal(await choose('正文的 50%'), false)
    assert.equal(await t.text(), '前面\n\n<div align="center"><img src="big.svg" alt="" width="50%" /></div>\n\n后面\n')
    assert.equal(await choose('正文的 50%'), true)
    await choose('原始大小')
    await choose('靠左')
    assert.equal(await t.text(), '前面\n\n![](big.svg)\n\n后面\n')
  }
})
