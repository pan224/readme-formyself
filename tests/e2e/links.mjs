/** Links between documents: written with `[[`, followed, and listed below the outline of the document they lead to. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

const files = {
  'notes/我.md': '# 我\n\n开头\n',
  'notes/安装 入门.md': '# 安装\n\n先读[我](我.md)再说。\n\n还有[这里](我.md#开头)。\n',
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
const linksOf = async (t) => { await until(t, () => !document.querySelector('.sidebar-links').hidden); return t.page.evaluate(() => [...document.querySelector('.sidebar-links').children].map((x) => (x.matches('.link-hit') ? [...x.children].map((y) => y.textContent).join('|') : x.textContent))) }
/** What is pointed at just now. */
const lit = (t) => t.page.evaluate(() => document.getAnimations().map((a) => a.effect.target).filter((x) => x.closest('#content')).map((x) => x.textContent))

await suite('links', { files, open: 'notes/我.md', settings }, {
  'two brackets offer the documents of the folder, and write an ordinary link': async (t) => {
    await t.page.evaluate((p) => window.__app.sidebar.setFolder(p), at(t, 'notes'))
    await t.caret('开头', 2)
    await t.type('，见[[')
    await shown(t)
    assert.deepEqual(await list(t), ['安装 入门*', '十', '别的深', '计划(1)深'])
    await t.type('计划')
    await until(t, () => [...document.querySelectorAll('.md-suggest')].some((x) => !x.hidden && x.childElementCount === 2 && x.textContent.startsWith('计划(1)')))
    await t.shot('links-suggest')
    await t.press('Enter')
    assert.equal(await t.text(), '# 我\n\n开头，见[计划(1)](深/计划%281%29.md)\n')
    assert.equal(await list(t), null)
    await t.type('。[[')
    await shown(t)
    await t.press('ArrowDown', 'ArrowUp', 'Tab')
    assert.equal(await t.text(), '# 我\n\n开头，见[计划(1)](深/计划%281%29.md)。[安装 入门](安装%20入门.md)\n')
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
    assert.deepEqual(await linksOf(t), ['链接到本文3', '安装 入门', '安装|先读我再说。', '还有这里。|指向本文“#开头”', '计划(1)', '计划|见 我'])
    assert.deepEqual(await t.page.locator('.sidebar-links mark').allTextContents(), ['我', '这里', '我'])
    await t.shot('links')
    await t.page.locator('.sidebar-links .search-hit').nth(1).click()
    await until(t, () => window.__app.name === '安装 入门.md')
    assert.equal(await t.page.evaluate(() => window.__app.editor.view.state.selection.$from.parent.textContent), '还有[这里](我.md#开头)。')
    assert.deepEqual(await lit(t), ['这里'])
    // Nothing leads there, but it leads elsewhere.
    await until(t, () => document.querySelector('.sidebar-links summary').textContent === '本文的链接2')
    assert.deepEqual(await linksOf(t), ['本文的链接2', '我', '安装|先读我再说。', '还有这里。|那篇里没有“#开头”'])
    // As soon as something does, it is there.
    writeFileSync(at(t, 'notes/十.md'), '# 十\n\n[来](<安装 入门.md>)\n')
    await until(t, () => document.querySelector('.sidebar-links summary').textContent === '链接到本文1本文的链接2')
    assert.deepEqual((await linksOf(t)).slice(1), ['十', '十|来'])
    // Folded up, it stays so.
    await t.page.locator('.sidebar-links summary .active').click()
    await openFile(t, 'notes/我.md')
    await until(t, () => document.querySelectorAll('.link-from').length === 2)
    assert.equal(await t.page.evaluate(() => document.querySelector('.sidebar-links').open), false)
    await t.page.locator('.sidebar-tab').first().click()
    assert.equal(await t.page.locator('.sidebar-links').isHidden(), true)
  },
  'the list says where each link stands, and a click points at it': async (t) => {
    const long = (n) => Array.from({ length: n }, (_, i) => `第 ${i} 段文字。\n`).join('\n')
    mkdirSync(at(t, 'notes/引'), { recursive: true })
    const wide = '很长的一段。'.repeat(150)
    writeFileSync(at(t, 'notes/引/本文.md'), '# 本文\n\n## 2.1 方法\n\n字\n')
    writeFileSync(at(t, 'notes/引/甲.md'), `先看[本文](本文.md)。\n\n# 甲篇\n\n${long(50)}\n## 一、比较\n\n### 细节\n\n| 项目 | 出处 |\n| --- | --- |\n| 增益 | 见 [方法](本文.md#21-方法) |\n| 噪声 | 见 [方法](本文.md#21-方法) |\n\n${long(50)}\n## 二、结论\n\n${wide}依据是[**本文**](本文.md)的结果，还有[别处](本文.md#没有)。${wide}\n\n${long(20)}`)
    await t.cmd('outline')
    await openFile(t, 'notes/引/本文.md')
    await until(t, () => document.querySelectorAll('.link-hit').length === 5)
    // It was folded up before.
    await t.page.locator('.sidebar-links summary .active').click()
    const list = await linksOf(t)
    assert.deepEqual(list.slice(0, 5), ['链接到本文5', '甲', '开头|先看本文。', '一、比较\u00a0›\u00a0细节|增益 | 见 方法|指向本文“2.1 方法”', '噪声 | 见 方法|指向本文“2.1 方法”'])
    assert.ok(/^甲篇\u00a0›\u00a0二、结论\|….{24}本文的结果/.test(list[5]) && list[6].endsWith('|指向本文“#没有”'), list.slice(5).join('\n'))
    assert.match(await t.page.locator('.link-hit').nth(1).getAttribute('title'), /^甲\.md\n甲篇 › 一、比较 › 细节\n第 \d+ 行$/)
    // The words of the link itself can be seen without a click.
    assert.ok(await t.page.evaluate(() => [...document.querySelectorAll('.link-text')].every((x) => x.querySelector('mark').getBoundingClientRect().bottom <= x.getBoundingClientRect().bottom + 1)))
    await t.shot('links-where')
    const go = async (i) => {
      await t.page.locator('.link-hit').nth(i).click()
      await until(t, () => window.__app.name === '甲.md')
      return t.page.evaluate(() => {
        const [el] = document.getAnimations().map((a) => a.effect.target).filter((x) => x.closest('#content'))
        const [r, c] = [el.getBoundingClientRect(), document.getElementById('content').getBoundingClientRect()]
        return { text: el.textContent, row: el.closest('tr')?.rowIndex, inView: r.top >= c.top && r.bottom <= c.bottom, signs: !!el.querySelector('.md-link-open') }
      })
    }
    assert.deepEqual(await go(2), { text: '方法', row: 2, inView: true, signs: false })
    await t.shot('links-arrived')
    // Also far down in a long paragraph.
    await openFile(t, 'notes/引/本文.md')
    await until(t, () => document.querySelectorAll('.link-hit').length === 5)
    const deep = await go(4)
    assert.ok(deep.text === '别处' && deep.inView, JSON.stringify(deep))
    // The document has been changed meanwhile and not saved: the link is found all the same.
    await t.page.evaluate(() => { const { view } = window.__app.editor; view.dispatch(view.state.tr.insertText('新', 1)); view.dispatch(view.state.tr.insert(0, view.state.schema.nodes.paragraph.create(null, view.state.schema.text('多一段')))) })
    await openFile(t, 'notes/引/本文.md')
    await until(t, () => document.querySelectorAll('.link-hit').length === 5)
    assert.deepEqual(await go(1), { text: '方法', row: 1, inView: true, signs: false })
    // The name of the document leads to the first of them.
    await openFile(t, 'notes/引/本文.md')
    await until(t, () => document.querySelectorAll('.link-hit').length === 5)
    await t.page.locator('.link-from').click()
    await until(t, () => window.__app.name === '甲.md')
    assert.deepEqual(await lit(t), ['本文'])
    // In source mode the line is shown.
    await t.press('Control+/')
    await openFile(t, 'notes/引/本文.md')
    await until(t, () => document.querySelectorAll('.link-hit').length === 5)
    await t.page.locator('.link-hit').nth(1).click()
    await until(t, () => window.__app.name === '甲.md')
    assert.equal(await t.page.evaluate(() => { const s = window.__app.editor.source; return s ? s.state.sliceDoc(s.state.selection.main.head, s.state.selection.main.head + 4) : '' }), '[方法]')
    await until(t, () => document.getAnimations().some((a) => a.effect.target.matches('.cm-line') && a.effect.target.textContent.startsWith('| 增益')))
    await t.shot('links-source')
    await t.press('Control+/')
    await t.answer(1)
    await t.cmd('close')
    await openFile(t, 'notes/我.md')
    await t.page.locator('.sidebar-tab').first().click()
  },
  'the links of the document itself are listed as well': async (t) => {
    const long = (n) => Array.from({ length: n }, (_, i) => `第 ${i} 段文字。\n`).join('\n')
    writeFileSync(at(t, 'notes/引/乙.md'), `# 乙篇\n\n见[本文](本文.md#21-方法)。\n\n${long(40)}\n## 二、比较\n\n| 项目 | 出处 |\n| --- | --- |\n| 增益 | 见 [方法](本文.md#没有) |\n\n${long(40)}\n### 细节\n\n${'很长的一段。'.repeat(150)}还有[**甲**](甲.md)和[丢了**的**](丢了.md)，[网](https://a.b/c.md)不算。\n\n${long(20)}`)
    writeFileSync(at(t, 'notes/引/丙.md'), '# 丙\n\n[到乙](乙.md)\n')
    await t.cmd('outline')
    await openFile(t, 'notes/引/乙.md')
    await until(t, () => document.querySelector('.sidebar-links summary').textContent === '链接到本文1本文的链接4')
    await t.page.locator('.sidebar-links summary button').last().click()
    assert.deepEqual(await linksOf(t), ['链接到本文1本文的链接4', '本文', '乙篇|见本文。|指向“2.1 方法”', '乙篇\u00a0›\u00a0二、比较|增益 | 见 方法|那篇里没有“#没有”', '丢了找不到', '二、比较\u00a0›\u00a0细节|…' + '很长的一段。'.repeat(4).slice(-20) + '还有甲和丢了的，网不算。', '甲', '二、比较\u00a0›\u00a0细节|…' + '很长的一段。'.repeat(4).slice(-22) + '还有甲和丢了的，网不算。'])
    await t.shot('links-out')
    const caret = () => t.page.evaluate(() => window.__app.editor.view.state.selection.from)
    const before = await caret()
    const go = async (i) => {
      await t.page.locator('.link-hit').nth(i).click()
      return t.page.evaluate(() => {
        const all = document.getAnimations()
        const last = Math.min(...all.map((a) => a.currentTime))
        const parts = all.filter((a) => a.currentTime <= last + 5).map((a) => a.effect.target)
        const el = parts[0]
        const [r, c] = [el.getBoundingClientRect(), document.getElementById('content').getBoundingClientRect()]
        return parts.map((x) => x.textContent).join('|') + (r.top >= c.top && r.bottom <= c.bottom && r.width ? '' : ' out of view')
      })
    }
    for (const [i, words] of [[3, '甲'], [0, '本文'], [1, '方法'], [2, '丢了|的']]) assert.equal(await go(i), words)
    // The caret stays where one was writing.
    assert.equal(await caret(), before)
    assert.equal(await t.page.evaluate(() => window.__app.editor.dirty), false)
    // They follow the text.
    await t.caret('见[本文]', 0)
    await t.type('[新](丙.md)')
    await until(t, () => document.querySelector('.sidebar-links summary').textContent === '链接到本文1本文的链接5')
    assert.ok((await linksOf(t)).join().includes('丙,乙篇|新见本文。'), (await linksOf(t)).join())
    await t.press('Control+z')
    // So do the files: what is made is found.
    writeFileSync(at(t, 'notes/引/丢了.md'), '# 在了\n')
    await until(t, () => document.querySelectorAll('.link-hit').length === 4 && !document.querySelector('.link-from .link-lost'))
    // The name opens the document, Ctrl and a click on the place opens what the link leads to.
    await t.page.locator('.link-from').nth(2).click()
    await until(t, () => window.__app.name === '甲.md')
    await openFile(t, 'notes/引/乙.md')
    await until(t, () => document.querySelectorAll('.link-hit').length === 4)
    await t.page.locator('.link-hit').nth(0).click({ modifiers: ['Control'] })
    await until(t, () => window.__app.name === '本文.md' && window.__app.editor.view.state.selection.$from.parent.textContent === '2.1 方法')
    await openFile(t, 'notes/引/乙.md')
    // In source mode as well.
    await t.press('Control+/')
    await until(t, () => document.querySelectorAll('.link-hit').length === 4)
    await t.page.locator('.link-hit').nth(1).click()
    await until(t, () => document.getAnimations().some((a) => a.effect.target.matches('.cm-line') && a.effect.target.textContent.startsWith('| 增益')))
    await t.press('Control+/')
    // Which of the two was looked at stays so; back to the other one.
    await until(t, () => document.querySelector('.sidebar-links summary .active').textContent === '本文的链接4')
    await t.page.locator('.sidebar-links summary button').first().click()
    assert.deepEqual((await linksOf(t)).slice(1), ['丙', '丙|到乙'])
    await openFile(t, 'notes/我.md')
    await t.page.locator('.sidebar-tab').first().click()
  },
  'a link can lead to a heading of another document': async (t) => {
    const at0 = () => t.page.evaluate(() => {
      const { $from } = window.__app.editor.view.state.selection
      const box = document.getElementById('content').getBoundingClientRect()
      return { name: window.__app.name, text: $from.parent.textContent, top: Math.round(window.__app.editor.view.coordsAtPos($from.pos).top - box.top) }
    })
    const follow = async (i) => {
      const box = await t.page.locator('#write [data-href]').nth(i).boundingBox()
      await t.page.keyboard.down('Control')
      await t.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await t.page.keyboard.up('Control')
    }
    const back = async () => { await openFile(t, 'notes/来处.md') }
    const long = (n) => Array.from({ length: n }, (_, i) => `第 ${i} 段文字。\n`).join('\n')
    writeFileSync(at(t, 'notes/长文.md'), `# 长文\n\n${long(60)}\n## 1. 第二节：方法\n\n${long(60)}\n## 尾 声\n\n${long(60)}`)
    writeFileSync(at(t, 'notes/来处.md'), '[一](长文.md#1--第二节方法)\n\n[二](长文#%E5%B0%BE-%E5%A3%B0)\n\n[三](长文.md#没有这一节)\n\n[四](#原处)\n\n[五](来处.md#原处)\n\n' + long(60) + '\n## 原处\n')
    await back()
    // Not open yet.
    await follow(0)
    await until(t, () => window.__app.editor.view.state.selection.$from.parent.textContent === '1. 第二节：方法')
    let now = await at0()
    assert.equal(now.name, '长文.md')
    assert.ok(now.top > 0 && now.top < 90, `the heading is ${now.top} px below the upper edge`)
    // Open in another tab.
    await back()
    await follow(1)
    await until(t, () => window.__app.editor.view.state.selection.$from.parent.textContent === '尾 声')
    now = await at0()
    assert.ok(now.name === '长文.md' && now.top > 0 && now.top < 90, JSON.stringify(now))
    // One that is not there: the document opens all the same, where it was.
    await back()
    await follow(2)
    await until(t, () => window.__app.name === '长文.md' && document.querySelector('.md-toast')?.textContent.includes('没有这一节'))
    assert.equal((await at0()).text, '尾 声')
    // To itself, with its name and without.
    for (const i of [3, 4]) {
      await back()
      await t.press('Control+Home')
      await follow(i)
      await until(t, () => window.__app.editor.view.state.selection.$from.parent.textContent === '原处')
    }
    // In source mode a document stays in it.
    await t.press('Control+/')
    await openFile(t, 'notes/长文.md')
    await t.press('Control+/')
    await back()
    await t.press('Control+/', 'Control+Home')
    await follow(0)
    await until(t, () => { const s = window.__app.editor.source; return s && s.state.doc.lineAt(s.state.selection.main.head).text === '## 1. 第二节：方法' })
    await t.press('Control+/')
  },
  'links follow a document that gets another name': async (t) => {
    const put = (name, text) => { mkdirSync(join(at(t, name), '..'), { recursive: true }); writeFileSync(at(t, name), text) }
    const on = (name) => readFileSync(at(t, name), 'utf8')
    const said = () => until(t, () => document.querySelector('.md-toast')?.textContent.startsWith('已更新'))
    await t.cmd('fileTree')
    put('改/目标.md', '# 目标\n\n[自己](目标.md#目标) ![图](图/x.png)\n')
    put('改/图/x.png', '')
    // Closed, with line ends that differ; open and saved; open and out of view, unsaved; in view, unsaved.
    put('改/关着.md', '看[目标](目标.md)。\r\n二\n三 `[目标](目标.md)`\r\n')
    put('改/开着.md', '开着[目标](./目标.md#目标)\n')
    put('改/后台.md', '后台[目标](目标.md)\n\n*  原样\n\n尾\n')
    put('改/前台.md', '前台[目标](目标)\n\n末尾\n')
    await t.page.evaluate((p) => window.__app.sidebar.setFolder(p), at(t, '改'))
    await openFile(t, '改/开着.md')
    await openFile(t, '改/后台.md')
    await t.caret('尾', 1)
    await t.type('加')
    await openFile(t, '改/前台.md')
    await t.caret('末尾', 2)
    await t.type('加')
    const asked = await t.asks(0, async () => {
      await t.page.evaluate((p) => window.__app.sidebar.op('rename', p, '新的 名字.md'), at(t, '改/目标.md'))
      await said()
    })
    assert.equal(asked.message, '有 4 篇文档链接到“目标.md”，要一起改成“新的 名字.md”吗？')
    assert.match(asked.detail, /关着\.md/)
    assert.equal(on('改/新的 名字.md'), '# 目标\n\n[自己](新的%20名字.md#目标) ![图](图/x.png)\n')
    assert.equal(on('改/关着.md'), '看[目标](新的%20名字.md)。\r\n二\n三 `[目标](目标.md)`\r\n')
    // What was not saved is not in the file now either.
    assert.equal(on('改/前台.md'), '前台[目标](目标)\n\n末尾\n')
    await until(t, () => window.__app.editor.getText() === '前台[目标](新的%20名字)\n\n末尾加\n')
    assert.equal(await t.page.evaluate(() => window.__app.dirty), true)
    assert.equal(on('改/后台.md'), '后台[目标](目标.md)\n\n*  原样\n\n尾\n')
    await openFile(t, '改/后台.md')
    await until(t, () => window.__app.editor.getText() === '后台[目标](新的%20名字.md)\n\n*  原样\n\n尾加\n')
    await openFile(t, '改/开着.md')
    await until(t, () => window.__app.editor.getText() === '开着[目标](./新的%20名字.md#目标)\n')
    assert.equal(await t.page.evaluate(() => window.__app.dirty), false)
    assert.equal(on('改/开着.md'), '开着[目标](./新的%20名字.md#目标)\n')
    // It can be saved without a question, and the old text is among the versions.
    await t.press('Control+End')
    await t.type('。')
    await t.press('Control+s')
    await until(t, () => !window.__app.dirty)
    const { versions } = await t.page.evaluate((p) => window.cinnabar.versions(p), at(t, '改/关着.md'))
    assert.equal(await t.page.evaluate(([p, id]) => window.cinnabar.versionText(p, id), [at(t, '改/关着.md'), versions[0].id]), '看[目标](目标.md)。\n二\n三 `[目标](目标.md)`\n')
    for (const name of ['后台', '前台']) { await openFile(t, `改/${name}.md`); await t.press('Control+s'); await until(t, () => !window.__app.dirty) }
  },
  'links go on leading elsewhere from a document that is moved, and may be left alone': async (t) => {
    const on = (name) => readFileSync(at(t, name), 'utf8')
    const op = (...args) => t.page.evaluate((x) => window.__app.sidebar.op(...x), args)
    mkdirSync(at(t, '改/深'))
    await openFile(t, '改/前台.md')
    // In source mode, where the caret stays.
    await t.press('Control+/')
    await t.press('Control+End')
    const { message } = await t.asks(0, async () => {
      await op('move', at(t, '改/前台.md'), at(t, '改/深'))
      await until(t, () => window.__app.editor.getText().startsWith('前台[目标](../新的%20名字)'))
    })
    assert.equal(message, '“前台.md”里有链接或图片指向原来的位置，要一起更新吗？')
    assert.equal(await t.page.evaluate(() => { const { state } = window.__app.editor.source; return state.doc.length - state.selection.main.head }), 0)
    assert.equal(on('改/深/前台.md'), '前台[目标](../新的%20名字)\n\n末尾加\n')
    await t.press('Control+/')
    // A folder, and nobody asks.
    await t.page.evaluate(() => window.cinnabar.setSettings({ linksOnMove: 'always' }))
    writeFileSync(at(t, '改/关着.md'), '[一](深/前台.md)\n')
    await op('rename', at(t, '改/深'), '更深')
    for (let i = 0; i < 40 && !on('改/关着.md').includes('更深'); i++) await t.page.waitForTimeout(50)
    assert.equal(on('改/关着.md'), '[一](更深/前台.md)\n')
    // Left alone.
    await t.page.evaluate(() => window.cinnabar.setSettings({ linksOnMove: 'never' }))
    await op('rename', at(t, '改/更深'), '深')
    await t.page.waitForTimeout(300)
    assert.equal(on('改/关着.md'), '[一](更深/前台.md)\n')
    await t.page.evaluate(() => window.cinnabar.setSettings({ linksOnMove: 'ask' }))
    // Another No.
    writeFileSync(at(t, '改/关着.md'), '[一](深/前台.md)\n')
    await t.asks(1, async () => { await op('rename', at(t, '改/深/前台.md'), '后来.md') })
    await t.page.waitForTimeout(200)
    assert.equal(on('改/关着.md'), '[一](深/前台.md)\n')
  }
})
