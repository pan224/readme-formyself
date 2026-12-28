/** Links between documents: written with `[[`, followed, and listed below the outline of the document they lead to. */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
const list = (t) => t.page.evaluate(() => { const b = [...document.querySelectorAll('.md-suggest')].find((x) => !x.hidden); return b ? [...b.children].filter((x) => x.role === 'option').map((x) => x.textContent + (x.className === 'active' ? '*' : '')) : null })
const until = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 5000 })
const shown = (t) => until(t, () => [...document.querySelectorAll('.md-suggest')].some((x) => !x.hidden))
const at = (t, name) => join(t.work, name)
const openFile = async (t, name) => { await t.page.evaluate((p) => window.__app.openPath(p), at(t, name)); await until(t, (n) => window.__app.name === n, name.split('/').at(-1)) }
const linksOf = async (t) => { await until(t, () => !document.querySelector('.sidebar-links').hidden); return t.page.evaluate(() => [...document.querySelector('.sidebar-links').children].map((x) => [...x.childNodes].map((y) => y.textContent).join('|'))) }
const lists = (t, ...rows) => until(t, (want) => { const x = document.querySelector('.sidebar-links'); return !x.hidden && [...x.querySelectorAll('.link-doc')].map((y) => [...y.children].map((z) => z.textContent).join('|')).join() === want }, rows.join())
const row = (t, name) => t.page.locator('.link-doc', { has: t.page.locator('.file-name', { hasText: new RegExp(`^${name.replace(/[()]/g, '\\$&')}$`) }) })
/** What the card says, one line for each place. */
const card = (t) => t.page.evaluate(() => { const x = document.getElementById('link-card'); return x.hidden ? null : [...x.children].map((y) => [...y.children].filter((z) => !z.matches('.icon')).map((z) => z.textContent).join('|') || y.textContent) })
const where = (t) => t.page.evaluate(() => [window.__app.name, window.__app.editor.view.state.selection.from, document.getElementById('content').scrollTop, window.__app.tabs.length].join())
const op = (t, what, name, arg) => t.page.evaluate(async ([what, p, arg]) => { await window.__app.sidebar.op(what, p, arg); await window.__app.following }, [what, at(t, name), arg])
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
    await until(t, () => [...document.querySelectorAll('.md-suggest')].some((x) => !x.hidden && [...x.children].map((y) => y.textContent).join('|') === '文档|计划(1)深|还没有的文档|新建“计划”点开链接时创建'))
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
  'a name that is written out to the second bracket is a link as well': async (t) => {
    for (const [typed, made] of [['[[十]]。', '一[十](十.md)。\n'], ['[[十]一', '一[十](十.md)一\n'], ['[[没有这篇]]。', '一[[没有这篇]]。\n']]) {
      await t.load('一\n')
      await t.press('Control+End')
      await t.type(typed.slice(0, 3))
      await shown(t)
      for (const x of typed.slice(3)) await t.type(x)
      assert.equal(await t.text(), made)
    }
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
  'what is typed before the names are there counts as well': async (t) => {
    await t.app.evaluate(({ ipcMain }) => {
      const real = ipcMain._invokeHandlers.get('file-names')
      ipcMain.removeHandler('file-names')
      ipcMain.handle('file-names', async (...a) => { await new Promise((done) => { globalThis.__go = done }); ipcMain.removeHandler('file-names'); ipcMain.handle('file-names', real); return real(...a) })
    })
    await t.load('一\n')
    await t.press('Control+End')
    await t.type('[[安装')
    assert.equal(await list(t), null)
    await t.app.evaluate(() => globalThis.__go())
    await shown(t)
    assert.equal((await list(t)).some((x) => x.startsWith('十')), false)
    await t.press('Enter')
    assert.match(await t.text(), /^一\[安装 入门\]\(/)
  },
  'a name that does not exist becomes a link to a new document': async (t) => {
    await t.load('一\n')
    await t.press('Control+End')
    await t.type('[[新的一篇')
    await until(t, () => [...document.querySelectorAll('.md-suggest')].some((x) => !x.hidden && x.textContent.includes('新建')))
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
  'below the outline are the documents linked with this one, and to look at them moves nothing': async (t) => {
    await lists(t, '安装 入门|提到本文', '计划(1)|提到本文')
    assert.equal((await linksOf(t))[0], '相关文档|2')
    const before = await where(t)
    // The mouse alone brings the card, and takes it along.
    await row(t, '安装 入门').hover()
    await until(t, () => !document.getElementById('link-card').hidden)
    assert.deepEqual(await card(t), ['安装 入门|打开这篇', '它有 2 处提到本文', '安装|打开这里|先读我再说。', '安装|打开这里|还有这里。|本文里没有“#开头”'])
    assert.deepEqual(await t.page.locator('#link-card mark').allTextContents(), ['我', '这里'])
    await t.shot('links')
    await t.page.locator('#link-card').hover()
    await t.page.waitForTimeout(400)
    assert.ok(await card(t))
    await t.page.locator('#content').hover()
    await until(t, () => document.getElementById('link-card').hidden)
    // A click keeps it, and nothing else happens; another one, Esc or a click elsewhere puts it away.
    await row(t, '计划(1)').click()
    await t.page.locator('#content').hover()
    await t.page.waitForTimeout(400)
    assert.deepEqual(await card(t), ['计划(1)|打开这篇', '它有 1 处提到本文', '计划|打开这里|见 我'])
    await row(t, '计划(1)').click()
    assert.equal(await card(t), null)
    await row(t, '计划(1)').click()
    await t.press('Escape')
    assert.equal(await card(t), null)
    await row(t, '计划(1)').click()
    await t.page.locator('.sidebar-tabs').click({ position: { x: 150, y: 10 } })
    assert.equal(await card(t), null)
    assert.equal(await where(t), before)
    // By keyboard one comes to the buttons, and back to the row.
    await row(t, '计划(1)').evaluate((x) => { x.tabIndex = -1; x.focus() })
    await t.press('Enter')
    assert.equal(await t.page.evaluate(() => document.activeElement.textContent), '打开这篇')
    await t.press('Escape')
    assert.equal(await t.page.evaluate(() => document.activeElement.dataset.path?.split('\\').at(-1)), '计划(1).md')
    // Only the button leads there.
    await row(t, '安装 入门').click()
    await t.page.locator('.link-place button').nth(1).click()
    await until(t, () => window.__app.name === '安装 入门.md')
    assert.equal(await card(t), null)
    assert.equal(await t.page.evaluate(() => window.__app.editor.view.state.selection.$from.parent.textContent), '还有[这里](我.md#开头)。')
    assert.deepEqual(await lit(t), ['这里'])
    await lists(t, '我|1 处失效')
    // As soon as something links here, it is there.
    writeFileSync(at(t, 'notes/十.md'), '# 十\n\n[来](<安装 入门.md>)\n')
    await lists(t, '十|提到本文', '我|1 处失效')
    // Folded up, it stays so.
    await t.page.locator('.sidebar-links summary').click()
    await openFile(t, 'notes/我.md')
    await lists(t, '安装 入门|提到本文', '计划(1)|提到本文')
    assert.equal(await t.page.evaluate(() => document.querySelector('.sidebar-links').open), false)
    await t.page.locator('.sidebar-links summary').click()
    // Below the files it is the same, but not while one searches.
    await t.page.locator('.sidebar-tab').first().click()
    assert.deepEqual((await linksOf(t)).slice(1), ['安装 入门|提到本文', '计划(1)|提到本文'])
    await t.page.locator('.sidebar-search-btn').click()
    assert.equal(await t.page.locator('.sidebar-links').isHidden(), true)
    await t.page.locator('.sidebar-search-btn').click()
    assert.equal(await t.page.locator('.sidebar-links').isHidden(), false)
  },
  'from file to file the list does not come and go': async (t) => {
    for (let i = 0; i < 40; i++) writeFileSync(at(t, `notes/篇${String(i).padStart(2, '0')}.md`), `# 篇 ${i}\n\n[我](我.md)\n`)
    const file = (name) => t.page.locator('.file-node', { has: t.page.locator('.file-name', { hasText: name }) })
    await file('篇20').click()
    await lists(t, '我|本文提到')
    // Every change of the height of the files is noted.
    await t.page.evaluate(() => {
      window.__tall = []
      window.__watch = new ResizeObserver(([x]) => window.__tall.push(x.contentRect.height))
      window.__watch.observe(document.getElementById('sidebar-content'))
    })
    for (const name of ['篇21', '篇22', '篇20']) { await file(name).click(); await until(t, (n) => window.__app.name === n + '.md' && !document.querySelector('.sidebar-links').inert, name) }
    assert.equal(await t.page.evaluate(() => { window.__watch.disconnect(); return window.__tall.length }), 1)
    // A file at the lower edge stays in view when the list appears.
    writeFileSync(at(t, 'notes/篇30.md'), '# 篇 30\n')
    await file('篇30').click()
    await until(t, () => document.querySelector('.sidebar-links').hidden)
    await t.page.evaluate(() => { const x = [...document.querySelectorAll('.file-node')].find((y) => y.textContent.includes('篇31')); x.scrollIntoView({ block: 'end' }) })
    await file('篇31').click()
    await lists(t, '我|本文提到')
    assert.ok(await t.page.evaluate(() => document.querySelector('.file-node.active').getBoundingClientRect().bottom <= document.getElementById('sidebar-content').getBoundingClientRect().bottom + 1))
    await row(t, '我').hover()
    await until(t, () => !document.getElementById('link-card').hidden)
    await t.shot('links-files')
    // A new document has none.
    await t.cmd('new')
    assert.equal(await t.page.locator('.sidebar-links').isHidden(), true)
    assert.equal(await card(t), null)
    await t.cmd('close')
    for (let i = 0; i < 40; i++) rmSync(at(t, `notes/篇${String(i).padStart(2, '0')}.md`))
    await openFile(t, 'notes/我.md')
    await lists(t, '安装 入门|提到本文', '计划(1)|提到本文')
  },
  'the folder is at the foot in every view, and nothing there moves': async (t) => {
    const feet = () => t.page.evaluate(() => ['.sidebar-folder-name', '.history-head'].map((x) => { const { top, left, width } = document.querySelector(x).getBoundingClientRect(); return [top, left, width].map(Math.round).join() }).join(' | '))
    const settled = () => t.page.waitForTimeout(400)
    await t.cmd('fileTree'); await settled()
    const at0 = await feet()
    const [name] = at0.split(' | ')
    // 十 leads nowhere and nothing leads to it, so there the list of linked documents is missing.
    for (const doc of ['notes/我.md', 'notes/十.md']) {
      await openFile(t, doc)
      for (const view of ['fileTree', 'outline', 'proofread', 'searchFiles', 'outline']) { await t.cmd(view); await settled(); assert.equal(await feet(), at0, `${doc}, ${view}`) }
    }
    // The drawer opens upwards.
    await t.page.locator('.history-head').click(); await settled()
    assert.equal((await feet()).split(' | ')[0], name)
    await t.page.locator('.history-head').click(); await settled()
    assert.equal(await feet(), at0)
    // In the outline there is only the name; whoever chooses another folder there sees what is in it, and a menu that is closed changes nothing.
    const choose = (id) => t.app.evaluate(({ ipcMain }, id) => { ipcMain.removeHandler('popup-menu'); ipcMain.handle('popup-menu', () => id) }, id)
    assert.deepEqual(await t.page.evaluate(() => [...document.querySelectorAll('.sidebar-footer button')].filter((x) => getComputedStyle(x).visibility === 'visible').map((x) => x.textContent)), ['notes'])
    const view = () => t.page.evaluate(() => document.querySelector('.sidebar-tab.active').textContent)
    await choose(null)
    await t.page.locator('.sidebar-folder-name').click(); await settled()
    assert.equal(await view(), '大纲')
    await choose('go:' + at(t, 'notes/深'))
    await t.page.locator('.sidebar-folder-name').click()
    await until(t, () => document.querySelector('.sidebar-folder-name').textContent === '深' && [...document.querySelectorAll('.file-name')].some((x) => x.textContent === '别的'))
    assert.equal(await view(), '文件')
    assert.equal((await feet()).split(' | ')[0], name)
    await t.page.evaluate((p) => window.__app.sidebar.setFolder(p), at(t, 'notes'))
    await openFile(t, 'notes/我.md')
  },
  'the card says where each link stands, and its button points at it': async (t) => {
    const long = (n) => Array.from({ length: n }, (_, i) => `第 ${i} 段文字。\n`).join('\n')
    mkdirSync(at(t, 'notes/引'), { recursive: true })
    const wide = '很长的一段。'.repeat(150)
    writeFileSync(at(t, 'notes/引/本文.md'), '# 本文\n\n## 2.1 方法\n\n字\n')
    writeFileSync(at(t, 'notes/引/甲.md'), `先看[本文](本文.md)。\n\n# 甲篇\n\n${long(50)}\n## 一、比较\n\n### 细节\n\n| 项目 | 出处 |\n| --- | --- |\n| 增益 | 见 [方法](本文.md#21-方法) |\n| 噪声 | 见 [方法](本文.md#21-方法) |\n\n${long(50)}\n## 二、结论\n\n${wide}依据是[**本文**](本文.md)的结果，还有[别处](本文.md#没有)。${wide}\n\n${long(20)}`)
    await t.cmd('outline')
    await openFile(t, 'notes/引/本文.md')
    await lists(t, '甲|提到本文')
    await row(t, '甲').click()
    const list = await card(t)
    assert.deepEqual(list.slice(0, 5), ['甲|打开这篇', '它有 5 处提到本文', '开头|打开这里|先看本文。', '甲篇 › 一、比较 › 细节|打开这里|增益 | 见 方法|指向“2.1 方法”', '甲篇 › 一、比较 › 细节|打开这里|噪声 | 见 方法|指向“2.1 方法”'])
    assert.ok(/^甲篇 › 二、结论\|打开这里\|….{24}本文的结果/.test(list[5]) && list[6].endsWith('|本文里没有“#没有”'), list.slice(5).join('\n'))
    // However long the paragraph is, one sees the link and not much else.
    assert.ok(await t.page.evaluate(() => [...document.querySelectorAll('.link-text')].every((x) => x.offsetHeight < 100 && x.querySelector('mark').getBoundingClientRect().bottom <= x.getBoundingClientRect().bottom + 1)))
    await t.shot('links-where')
    const go = async (i) => {
      if (!await card(t)) await row(t, '甲').click()
      await t.page.locator('.link-place button').nth(i).click()
      await until(t, () => window.__app.name === '甲.md')
      return t.page.evaluate(() => {
        const [el] = document.getAnimations().map((a) => a.effect.target).filter((x) => x.closest('#content'))
        const [r, c] = [el.getBoundingClientRect(), document.getElementById('content').getBoundingClientRect()]
        return { text: el.textContent, row: el.closest('tr')?.rowIndex, inView: r.top >= c.top && r.bottom <= c.bottom, signs: !!el.querySelector('.md-link-open') }
      })
    }
    const back = async () => { await openFile(t, 'notes/引/本文.md'); await lists(t, '甲|提到本文') }
    assert.deepEqual(await go(2), { text: '方法', row: 2, inView: true, signs: false })
    await t.shot('links-arrived')
    // Also far down in a long paragraph.
    await back()
    const deep = await go(4)
    assert.ok(deep.text === '别处' && deep.inView, JSON.stringify(deep))
    // The document has been changed meanwhile and not saved: the link is found all the same.
    await t.page.evaluate(() => { const { view } = window.__app.editor; view.dispatch(view.state.tr.insertText('新', 1)); view.dispatch(view.state.tr.insert(0, view.state.schema.nodes.paragraph.create(null, view.state.schema.text('多一段')))) })
    await back()
    assert.deepEqual(await go(1), { text: '方法', row: 1, inView: true, signs: false })
    // In source mode the line is shown.
    await t.press('Control+/')
    await back()
    await row(t, '甲').click()
    await t.page.locator('.link-place button').nth(1).click()
    await until(t, () => window.__app.name === '甲.md')
    assert.equal(await t.page.evaluate(() => { const s = window.__app.editor.source; return s ? s.state.sliceDoc(s.state.selection.main.head, s.state.selection.main.head + 4) : '' }), '[方法]')
    await until(t, () => document.getAnimations().some((a) => a.effect.target.matches('.cm-line') && a.effect.target.textContent.startsWith('| 增益')))
    await t.press('Control+/')
    await t.answer(1)
    await t.cmd('close')
    await openFile(t, 'notes/我.md')
    await t.page.locator('.sidebar-tab').first().click()
  },
  'the links of the document itself are there as well': async (t) => {
    const long = (n) => Array.from({ length: n }, (_, i) => `第 ${i} 段文字。\n`).join('\n')
    writeFileSync(at(t, 'notes/引/乙.md'), `# 乙篇\n\n见[本文](本文.md#21-方法)。\n\n${long(40)}\n## 二、比较\n\n| 项目 | 出处 |\n| --- | --- |\n| 增益 | 见 [方法](本文.md#没有) |\n\n${long(40)}\n### 细节\n\n${'很长的一段。'.repeat(150)}还有[**甲**](甲.md)和[丢了**的**](丢了.md)，[网](https://a.b/c.md)不算。\n\n${long(20)}`)
    writeFileSync(at(t, 'notes/引/丙.md'), '# 丙\n\n[到乙](乙.md)\n')
    writeFileSync(at(t, 'notes/引/甲.md'), '# 甲\n\n回到[乙](乙.md)\n')
    await t.cmd('outline')
    await openFile(t, 'notes/引/乙.md')
    await lists(t, '本文|1 处失效', '丙|提到本文', '丢了|找不到', '甲|互相提到')
    const open = async (name) => { await row(t, name).click(); return card(t) }
    assert.deepEqual(await open('本文'), ['本文|打开这篇', '本文有 2 处提到它', '乙篇|跳到这里|见本文。|指向“2.1 方法”', '乙篇 › 二、比较|跳到这里|增益 | 见 方法|那篇里没有“#没有”'])
    // From one row to the next the card goes along.
    assert.deepEqual(await open('丢了'), ['丢了|找不到这个文件|新建…', '本文有 1 处提到它', '乙篇 › 二、比较 › 细节|跳到这里|…' + '很长的一段。'.repeat(4).slice(-20) + '还有甲和丢了的，网不算。'])
    const both = await open('甲')
    assert.deepEqual([both.length, ...both.slice(0, 4)], [5, '甲|打开这篇', '它有 1 处提到本文', '甲|打开这里|回到乙', '本文有 1 处提到它'])
    await t.shot('links-out')
    await t.press('Escape')
    const before = await where(t)
    const go = async (name, i) => {
      await row(t, name).click()
      await t.page.locator('.link-place button', { hasText: '跳到这里' }).nth(i).click()
      return t.page.evaluate(() => {
        const all = document.getAnimations()
        const last = Math.min(...all.map((a) => a.currentTime))
        const parts = all.filter((a) => a.currentTime <= last + 5).map((a) => a.effect.target)
        const [r, c] = [parts[0].getBoundingClientRect(), document.getElementById('content').getBoundingClientRect()]
        return parts.map((x) => x.textContent).join('|') + (r.top >= c.top && r.bottom <= c.bottom && r.width ? '' : ' out of view')
      })
    }
    for (const [name, i, words] of [['甲', 0, '甲'], ['本文', 0, '本文'], ['本文', 1, '方法'], ['丢了', 0, '丢了|的']]) assert.equal(await go(name, i), words)
    // The caret stays where one was writing.
    assert.equal((await where(t)).split(',')[1], before.split(',')[1])
    assert.equal(await t.page.evaluate(() => window.__app.editor.dirty), false)
    // They follow the text, and so does a card that is open.
    await t.caret('见[本文]', 0)
    await row(t, '丙').click()
    await t.page.evaluate(() => { const { view } = window.__app.editor; view.dispatch(view.state.tr.insertText('[新](丙.md)')) })
    await lists(t, '本文|1 处失效', '丙|互相提到', '丢了|找不到', '甲|互相提到')
    assert.deepEqual((await card(t)).slice(3), ['本文有 1 处提到它', '乙篇|跳到这里|新见本文。'])
    await t.press('Escape', 'Control+z')
    // So do the files: what is made is found.
    writeFileSync(at(t, 'notes/引/丢了.md'), '# 在了\n')
    await lists(t, '本文|1 处失效', '丙|提到本文', '丢了|本文提到', '甲|互相提到')
    // In source mode as well.
    await t.press('Control+/')
    assert.equal((await open('本文')).length, 4)
    await t.page.locator('.link-place button').nth(1).click()
    await until(t, () => document.getAnimations().some((a) => a.effect.target.matches('.cm-line') && a.effect.target.textContent.startsWith('| 增益')))
    await t.press('Control+/')
    // The card goes with what it belongs to.
    await open('甲')
    await t.page.locator('#link-card header button').click()
    await until(t, () => window.__app.name === '甲.md')
    assert.equal(await card(t), null)
    await lists(t, '乙|互相提到')
    await open('乙')
    await t.cmd('toggleSidebar')
    assert.equal(await card(t), null)
    await t.cmd('toggleSidebar')
    await openFile(t, 'notes/我.md')
    await t.page.locator('.sidebar-tab').first().click()
  },
  'the mouse on a link shows what it leads to': async (t) => {
    writeFileSync(at(t, 'notes/长.md'), `---\ntitle: x\n---\n\n# 长篇\n\n开头**一段**，见[表][t]。\n\n## 1. 公式\n\n$E=mc^2$ 与注[^1]。\n\n<iframe src="https://a.b"></iframe>\n\n${'一段话。'.repeat(60)}\n\n${'又一段。'.repeat(60)}\n\n## 2. 别的\n\n别的内容\n\n[^1]: 注\n\n[t]: 十.md\n`)
    writeFileSync(at(t, 'notes/看.md'), '# 看\n\n[**全**文](长.md) [公式](长.md#1-公式) [没有](长.md#没有) [缺](缺了.md) [网](https://a.b/c) [这](#看)\n')
    await openFile(t, 'notes/看.md')
    const before = await where(t)
    // If it does not come, one wants to know what put it away.
    await t.page.evaluate(() => { window.__came = []; for (const k of ['mouseover', 'mouseleave', 'mousedown', 'blur', 'scroll', 'keydown']) window.addEventListener(k, (e) => window.__came.push([k, Math.round(performance.now()), e.clientX, e.clientY, e.target.className ?? ''].join(' ')), true) })
    const peek = async (words) => {
      await t.page.locator('#content h1').hover()
      await until(t, () => document.querySelector('.link-peek').hidden)
      await t.page.locator('#content [data-href]', { hasText: words }).first().hover()
      return until(t, () => !document.querySelector('.link-peek').hidden).catch(async () => assert.fail(`no preview of ${words}: ${await t.page.evaluate(() => [...window.__came.slice(-9), Math.round(performance.now())].join(' | '))}`)).then(() => t.page.evaluate(() => {
        const paper = document.querySelector('.peek-page').shadowRoot?.getElementById('write')
        return { title: document.querySelector('.peek-title').textContent, says: document.querySelector('.peek-page').hidden ? null : [...paper.children].map((x) => x.localName + ' ' + x.textContent.trim().slice(0, 9)), math: !!paper?.querySelector('.katex'), bold: paper?.querySelector('strong')?.textContent }
      }))
    }
    const whole = await peek('全')
    assert.deepEqual([whole.title, whole.says.slice(0, 3), whole.bold], ['长', ['h1 长篇', 'p 开头一段，见表。', 'h2 1. 公式'], '一段'])
    const part = await peek('公式')
    assert.deepEqual([part.title, part.says.length, part.says[0], part.math], ['长 › 1. 公式', 4, 'h2 1. 公式', true])
    assert.equal(await t.page.evaluate(() => document.querySelector('.peek-page').shadowRoot.querySelectorAll('iframe').length), 0)
    await t.shot('links-peek')
    assert.equal((await peek('没有')).title, '长那篇里没有“#没有”，这是它的开头')
    assert.deepEqual(await peek('缺'), { title: '缺了找不到这个文件', says: null, math: false, bold: undefined })
    // A heading of this document says only which it is.
    assert.deepEqual(await peek('这'), { title: '看', says: null, math: false, bold: undefined })
    // What comes from elsewhere keeps the words of the browser.
    await t.page.locator('#content h1').hover()
    await until(t, () => document.querySelector('.link-peek').hidden)
    await t.page.locator('#content [data-href]', { hasText: '网' }).first().hover()
    await t.page.waitForTimeout(600)
    assert.equal(await t.page.locator('.link-peek').isHidden(), true)
    assert.match(await t.page.locator('#content [data-href]', { hasText: '网' }).first().getAttribute('title'), /Ctrl/)
    // Writing puts it away.
    await peek('公式')
    await t.press('End')
    assert.equal(await t.page.locator('.link-peek').isHidden(), true)
    assert.equal((await where(t)).split(',')[0], before.split(',')[0])
    // At night it is dark paper as well.
    await t.page.evaluate(() => window.__app.patch({ colorMode: 'dark' }))
    await until(t, () => document.body.classList.contains('dark'))
    await peek('公式')
    await t.shot('links-peek-night')
    await t.page.evaluate(() => window.__app.patch({ colorMode: 'light' }))
    await until(t, () => !document.body.classList.contains('dark'))
    await openFile(t, 'notes/我.md')
  },
  'a link can lead to a heading of another document': async (t) => {
    const at0 = () => t.page.evaluate(() => {
      const { $from } = window.__app.editor.view.state.selection
      const box = document.getElementById('content').getBoundingClientRect()
      return { name: window.__app.name, text: $from.parent.textContent, top: Math.round(window.__app.editor.view.coordsAtPos($from.pos).top - box.top) }
    })
    const follow = async (i) => {
      const box = await t.page.locator('#content [data-href]').nth(i).boundingBox()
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
    // Its file as well, in case somebody throws the unsaved text away.
    assert.equal(on('改/前台.md'), '前台[目标](新的%20名字)\n\n末尾\n')
    await until(t, () => window.__app.editor.getText() === '前台[目标](新的%20名字)\n\n末尾加\n')
    assert.equal(await t.page.evaluate(() => window.__app.dirty), true)
    assert.equal(on('改/后台.md'), '后台[目标](新的%20名字.md)\n\n*  原样\n\n尾\n')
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
  'text that is not saved follows as well, undoing takes back only what was typed, and the caret stays': async (t) => {
    const put = (name, text) => { mkdirSync(join(at(t, name), '..'), { recursive: true }); writeFileSync(at(t, name), text) }
    const on = (name) => readFileSync(at(t, name), 'utf8')
    await t.cmd('fileTree')
    await t.page.evaluate(() => window.cinnabar.setSettings({ linksOnMove: 'always' }))
    put('随/乙.md', '# 乙\n')
    put('随/深/别的.md', '别的\n')
    put('随/甲.md', '# 甲\n\n见[乙](乙.md)，再见[乙](乙.md)。\n\n尾\n')
    await t.page.evaluate((p) => window.__app.sidebar.setFolder(p), at(t, '随'))
    await openFile(t, '随/甲.md')
    await t.caret('尾', 1)
    await t.page.keyboard.insertText('新[三](乙.md)')
    await op(t, 'rename', '随/乙.md', '一个长得多的名字.md')
    const is = async (want) => { for (let i = 0; i < 100 && await t.text() !== want; i++) await t.page.waitForTimeout(20); assert.equal(await t.text(), want) }
    const now = (n, x, link = '一个长得多的名字.md') => `# 甲\n\n见[乙](${n}${link})，再见[乙](${n}${link})。\n\n${x}\n`
    await is(now('', '尾新[三](一个长得多的名字.md)'))
    // What is typed next goes on where the caret was, and undoing never leads back to the old name.
    await t.type('句')
    assert.equal(await t.text(), now('', '尾新[三](一个长得多的名字.md)句'))
    await t.press('Control+z', 'Control+z')
    assert.equal(await t.text(), now('', '尾'))
    await t.press('Control+y', 'Control+y')
    // Twice in a row, and then the document itself.
    await op(t, 'rename', '随/一个长得多的名字.md', '丙.md')
    await op(t, 'rename', '随/丙.md', '丁.md')
    await is(now('', '尾新[三](丁.md)句', '丁.md'))
    await op(t, 'move', '随/甲.md', at(t, '随/深'))
    await is(now('../', '尾新[三](../丁.md)句', '丁.md'))
    assert.equal(on('随/深/甲.md'), now('../', '尾', '丁.md'))
    await t.press('Control+s')
    await until(t, () => !window.__app.dirty)
    // In source mode too, and going back to the page is no step to be undone.
    await t.cmd('sourceMode')
    await op(t, 'rename', '随/丁.md', '戊.md')
    await is(now('../', '尾新[三](../戊.md)句', '戊.md'))
    await t.cmd('sourceMode')
    await t.press('Control+z')
    assert.equal(await t.text(), now('../', '尾新[三](../戊.md)', '戊.md'))
    await t.press('Control+y')
    await until(t, () => !window.__app.dirty)
    // Another program writes something above the caret.
    await t.caret('尾', 1)
    writeFileSync(at(t, '随/深/甲.md'), on('随/深/甲.md').replace('见[', '别的程序写的一段。\n\n见['))
    await until(t, () => window.__app.editor.getText().includes('别的程序'))
    await t.type('巴')
    assert.ok((await t.text()).includes('\n\n尾巴新[三]'))
    await t.press('Control+s')
    await until(t, () => !window.__app.dirty)
    await t.page.evaluate(() => window.cinnabar.setSettings({ linksOnMove: 'ask' }))
  },
  'what is pasted, saved for the first time or brought back leads where it did': async (t) => {
    const put = (name, text) => { mkdirSync(join(at(t, name), '..'), { recursive: true }); writeFileSync(at(t, name), text) }
    const on = (name) => readFileSync(at(t, name), 'utf8')
    await t.page.evaluate(() => window.cinnabar.setSettings({ linksOnMove: 'always' }))
    put('处/归档/甲.md', '# 甲\n\n见[首页](../首页.md)和[丁](丁.md)。\n\n![图](asset/甲/image/a.svg)\n\n`[丁](丁.md)`\n')
    put('处/归档/丁.md', '# 丁\n')
    put('处/归档/asset/甲/image/a.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>')
    put('处/首页.md', '尾\n')
    await t.page.evaluate((p) => window.__app.sidebar.setFolder(p), at(t, '处'))
    await openFile(t, '处/归档/甲.md')
    await t.press('Control+a', 'Control+a', 'Control+c')
    await openFile(t, '处/首页.md')
    await t.press('Control+End', 'Control+v')
    await until(t, () => window.__app.editor.getText().includes('甲'))
    assert.equal(await t.text(), '尾\n\n# 甲\n\n见[首页](首页.md)和[丁](归档/丁.md)。\n\n![图](归档/asset/甲/image/a.svg)\n\n`[丁](丁.md)`\n')
    await t.press('Control+s')
    await until(t, () => !window.__app.dirty)
    // A document without a place cannot say yet where the others are from there.
    await t.cmd('new')
    await until(t, () => !window.__app.tab.file.path)
    await t.page.evaluate((p) => window.__app.editor.insertAt(window.__app.linkTo(p)), at(t, '处/归档/丁.md'))
    assert.match(await t.text(), /^\[丁\]\([A-Z]:\/.*归档\/丁\.md\)\n?$/i)
    await t.saveTo(at(t, '处/新的/笔记.md'))
    mkdirSync(at(t, '处/新的'))
    await t.press('Control+s')
    await until(t, () => window.__app.tab.file.path && !window.__app.dirty && window.__app.editor.getText().includes('(../'))
    assert.equal(on('处/新的/笔记.md').trim(), '[丁](../归档/丁.md)')
    // An earlier version of a document that has another place now, with a link that the present text has no more.
    await openFile(t, '处/归档/甲.md')
    await t.caret('和', 0)
    await t.press('Shift+End', 'Delete')
    await t.press('Control+s')
    await until(t, () => !window.__app.dirty)
    await op(t, 'move', '处/归档/甲.md', at(t, '处'))
    const versions = await t.page.evaluate(async (p) => Promise.all((await window.cinnabar.versions(p)).versions.map((v) => window.cinnabar.versionText(p, v.id))), at(t, '处/甲.md'))
    assert.equal(versions.at(-1), '# 甲\n\n见[首页](首页.md)和[丁](归档/丁.md)。\n\n![图](asset/甲/image/a.svg)\n\n`[丁](丁.md)`\n')
    await t.page.evaluate(() => window.cinnabar.setSettings({ linksOnMove: 'ask' }))
  },
  'a second name waits until the links have the first one': async (t) => {
    mkdirSync(at(t, '许多'), { recursive: true })
    const names = Array.from({ length: 60 }, (_, i) => at(t, `许多/看 ${i}.md`))
    for (const p of names) writeFileSync(p, '[去](零.md)\n')
    writeFileSync(at(t, '许多/零.md'), '# 零\n')
    await t.page.evaluate((p) => window.__app.sidebar.setFolder(p), at(t, '许多'))
    await t.page.evaluate(async ([p, q]) => { const { sidebar } = window.__app; await sidebar.op('rename', p, '一.md'); await sidebar.op('rename', q, '二.md') }, [at(t, '许多/零.md'), at(t, '许多/一.md')])
    await t.page.evaluate(() => window.__app.following)
    assert.deepEqual([...new Set(names.map((p) => readFileSync(p, 'utf8')))], ['[去](二.md)\n'])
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
