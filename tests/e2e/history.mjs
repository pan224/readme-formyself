/** Earlier versions: kept at each save, shown beside what came of them, and written back. */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { assert, start } from './harness.mjs'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const now = `# 计划\n\n先把门关好，再开灯。\n\n- 买菜\n- 洗碗\n\n| 名 | 值 |\n| :- | -: |\n| 甲 | 1 |\n| 乙 | 3 |\n\n公式 $a+b$ 在这里。\n\n\`\`\`js\nlet a = 2\n\`\`\`\n\n尾巴\n`
const old = `# 计划\n\n先把窗关好，再开灯。\n\n后来删掉的一段。\n\n- 买菜\n- 扫地\n- 洗碗\n\n| 名 | 值 |\n| :- | -: |\n| 甲 | 1 |\n| 乙 | 2 |\n\n公式 $a-b$ 在这里。\n\n\`\`\`js\nlet a = 1\n\`\`\`\n\n尾巴\n`
const older = '# 计划\n\n只有一句。\n'
const files = { 'a.md': now, 'b.md': '# 乙\n\n乙文\n', 'pic.png': png }
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
let t
let failed = 0
let count = 0
const [part, parts] = (process.argv[2] ?? '1/1').split('/').map(Number)
const step = async (name, options, fn) => {
  if (count++ % parts !== part - 1) return
  t = await start({ files, open: 'a.md', ...options })
  try { await fn(); assert.deepEqual(t.errors.splice(0), []); console.log(`  ok    history › ${name}`) } catch (e) {
    failed++
    await t.shot(`FAIL-history-${name.replace(/\W+/g, '_')}`).catch(() => {})
    console.log(`  FAIL  history › ${name}\n        ${String(e.stack).split('\n').slice(0, 24).join('\n        ')}`)
  }
  await t.close()
}
const at = (name) => join(t.work, name)
const read = (name) => readFileSync(at(name), 'utf8')
const until = (fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 5000 })
const folderOf = (name) => join(t.profile, 'history', createHash('sha256').update(at(name).toLowerCase()).digest('hex').slice(0, 24))
/** Puts versions where the app keeps them: `[text, hours ago]`, the newest first. */
const seed = (name, ...list) => {
  const folder = folderOf(name)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'path.txt'), at(name))
  list.forEach(([text, hours], i) => {
    const time = Math.floor(Date.now() - hours * HOUR)
    writeFileSync(join(folder, `${time}-${i ? Math.floor(Date.now() - list[i - 1][1] * HOUR) : time + MINUTE}-${text.replace(/\s+/g, '').length}.gz`), gzipSync(text))
  })
}
const kept = (name) => { const f = folderOf(name); return existsSync(f) ? readdirSync(f).filter((x) => x.endsWith('.gz')).length : 0 }
/** They are written while the app goes on. */
const keeps = async (name, n) => { for (let i = 0; i < 60 && kept(name) !== n; i++) await t.page.waitForTimeout(25); assert.equal(kept(name), n) }
const rows = () => t.page.locator('.history-list button')
const openPanel = async () => { await t.cmd('history'); await until(() => document.querySelector('#history.open') && document.querySelector('.history-list').childElementCount) }
const version = async (i) => { await rows().nth(i).click(); await until((k) => window.__app.version && document.querySelectorAll('.history-list button')[k]?.getAttribute('aria-current'), i) }
const live = () => until(() => !window.__app.version && !window.__app.tab.left)
const marks = () => t.page.evaluate(() => Object.fromEntries(['md-was-gone', 'md-was-new', 'md-was-changed', 'md-text-gone', 'md-text-new'].map((c) => [c.slice(3), [...document.querySelectorAll('#write .' + c)].map((x) => x.querySelector('.cm-content')?.textContent ?? x.textContent)])))
const editing = () => t.page.evaluate(() => document.querySelector('#write').isContentEditable)

await step('each save keeps the text from before, but not of every minute', {}, async () => {
  await t.press('Control+End')
  await t.type('一')
  await t.cmd('save')
  await until(() => !window.__app.dirty)
  await keeps('a.md', 1)
  await t.type('二')
  await t.cmd('save')
  await until(() => !window.__app.dirty)
  await keeps('a.md', 1)
  await openPanel()
  assert.equal(await rows().count(), 2)
  assert.match(await rows().nth(0).textContent(), /现在\+2 字/)
  // The panel follows what is written, and the text last saved is there as well.
  await t.page.locator('#write').click()
  await t.press('Control+End')
  await t.type('三四')
  await until(() => document.querySelectorAll('.history-list button').length === 3)
  assert.match((await rows().allTextContents()).join('|'), /现在\+2 字符\|\d+:\d\d 上次保存\+2 字符\|\d+:\d\d\d+ 字符/)
  await version(1)
  assert.equal(await t.page.locator('#version-bar strong').textContent(), '上次保存的内容')
  assert.deepEqual((await marks())['text-new'], ['三四'])
  await t.press('Escape')
  await live()
  assert.equal(await t.text(), now.trimEnd() + '一二三四\n')
})

await step('a version is laid out as usual, with what went and what came', {}, async () => {
  seed('a.md', [old, 2], [older, 50])
  await openPanel()
  assert.equal(await rows().count(), 3)
  assert.match((await rows().allTextContents())[1], /[+]\d+ 字/)
  await version(1)
  const m = await marks()
  assert.deepEqual(m['text-gone'], ['窗', '2', '$a-b$'])
  assert.equal(m['text-new'][0], '门')
  assert.equal(m['text-new'][1], '3')
  assert.deepEqual(m['was-gone'], ['后来删掉的一段。', '扫地', 'let a = 1'])
  assert.deepEqual(m['was-new'], ['let a = 2'])
  await t.shot('history')
  assert.equal(await editing(), false)
  assert.match(await t.page.locator('.version-count').textContent(), /^1 \/ \d$/)
  // The arrow keys go through the list.
  await t.press('ArrowDown')
  await until(() => /昨天|前|月/.test(document.querySelector('#version-bar strong').textContent) && document.querySelector('#write').textContent.includes('只有一句'))
  await t.press('ArrowUp')
  await until(() => document.querySelector('#write').textContent.includes('扫地'))
  await t.page.locator('#version-bar label').click()
  await until(() => !document.querySelector('#write :is(.md-was-gone, .md-text-new)'))
  assert.equal(await t.page.evaluate(() => window.__app.editor.view.state.doc.textContent.includes('let a = 2')), false)
  await t.page.locator('.version-copy').click()
  assert.equal((await t.app.evaluate(({ clipboard }) => clipboard.readText())).replaceAll('\r\n', '\n'), old)
  await t.press('Escape')
  await live()
  assert.equal(await editing(), true)
  assert.equal(await t.text(), now)
})

await step('nothing can be changed while a version is in view, and nothing is written', { settings: { autoSave: true } }, async () => {
  seed('a.md', [old, 2])
  await t.press('Control+End')
  await t.type('新')
  await openPanel()
  await version((await rows().count()) - 1)
  const saved = read('a.md')
  assert.equal(saved, now.trimEnd() + '新\n')
  await t.page.locator('#write p').first().click()
  await t.type('不行')
  await t.press('Enter', 'Backspace', 'Delete', 'Control+b', 'Control+s', 'Control+z', 'Control+x', 'Control+v', 'Tab', 'Control+/')
  await t.page.locator('#write .cm-content').first().click()
  await t.type('也不行')
  for (const id of ['strong', 'codeBlock', 'sourceMode', 'saveAs', 'undo', 'imagesClean', 'replace', 'deleteFile']) await t.cmd(id)
  assert.ok(await t.page.locator('.md-toast').textContent().then((x) => x.includes('正在看历史版本')))
  await t.page.waitForTimeout(1800)
  assert.equal(read('a.md'), saved)
  assert.ok(await t.page.evaluate(() => !!window.__app.version))
  await t.page.locator('.version-back').click()
  await live()
  assert.equal(await t.text(), saved)
  // What was typed before can still be undone.
  await t.page.locator('#write').click()
  await t.press('Control+z')
  assert.equal(await t.text(), now)
})

await step('restoring writes the version, keeps the text of now, and can be undone', {}, async () => {
  const loose = old.replace('- 买菜\n- 扫地', '*  买菜\n*  扫地').replace('- 洗碗', '*  洗碗')
  seed('a.md', [loose, 2])
  await t.press('Control+End')
  await t.type('还没存')
  await openPanel()
  await version(2)
  await t.page.locator('.version-restore').click()
  await live()
  await until(() => window.__app.editor.getText().includes('扫地'))
  assert.equal(await t.text(), loose)
  await t.press('Control+z')
  // To the letter, also what was never edited.
  assert.equal(await t.text(), now.trimEnd() + '还没存\n')
  await t.press('Control+y')
  assert.equal(await t.text(), loose)
  await t.cmd('save')
  await until(() => !window.__app.dirty)
  assert.equal(read('a.md'), loose)
  await until(() => !document.querySelector('.history-list').textContent.includes('上次保存'))
  assert.equal(await rows().count(), 3)
  await version(1)
  assert.equal(await t.page.evaluate(() => window.__app.version.text), now.trimEnd() + '还没存\n')
})

await step('a drawer at the foot of the side bar: clicked open, pulled up, and closed again', { settings: { sidebarVisible: true, sidebarMode: 'files', toolboxShown: true } }, async () => {
  seed('a.md', [old, 2], [older, 50])
  const head = t.page.locator('.history-head')
  const size = () => t.page.evaluate(() => { const [h, s] = ['#history', '#sidebar'].map((x) => document.querySelector(x).getBoundingClientRect()); return { height: Math.round(h.height), foot: Math.round(s.bottom - h.bottom), all: s.height, open: !!document.querySelector('#history.open') } })
  const pull = async (by) => { const b = await head.boundingBox(); await t.page.mouse.move(b.x + 40, b.y + 10); await t.page.mouse.down(); await t.page.mouse.move(b.x + 40, b.y + 10 - by / 2); await t.page.mouse.move(b.x + 40, b.y + 10 - by); await t.page.mouse.up() }
  const closed = await size()
  assert.ok(closed.height < 40 && closed.foot > 30 && closed.foot < 45 && !closed.open, JSON.stringify(closed))
  await head.click()
  await until(() => document.querySelectorAll('.history-list button').length === 3)
  const open = await size()
  assert.ok(open.open && open.foot === closed.foot && open.height > 200 && open.height < open.all / 2, JSON.stringify(open))
  // The toolbox stays where it is, but does nothing while a version is in view.
  await version(1)
  assert.equal(await t.page.locator('#toolbox').isVisible(), true)
  assert.equal(await t.page.evaluate(() => document.querySelector('.tool-scroll').inert), true)
  await t.shot('history-drawer')
  await t.press('Escape')
  await live()
  assert.equal(await t.page.evaluate(() => document.querySelector('.tool-scroll').inert), false)
  await head.click()
  await until(() => !document.querySelector('#history.open'))
  assert.equal((await size()).height, closed.height)
  // Pulled up, it stays as high as that, also the next time.
  await pull(300)
  await until(() => document.querySelectorAll('.history-list button').length === 3)
  const pulled = await size()
  assert.ok(Math.abs(pulled.height - closed.height - 300) <= 2 && pulled.open, JSON.stringify(pulled))
  await pull(-2000)
  await until(() => !document.querySelector('#history.open'))
  await head.click()
  await until(() => document.querySelector('#history.open'))
  assert.equal((await size()).height, pulled.height)
  // Never over the tabs of the side bar.
  await pull(3000)
  assert.ok((await size()).height <= open.all - 128)
  assert.equal(await t.page.locator('.sidebar-tab').first().isVisible(), true)
  // Without the side bar the command brings both.
  await t.cmd('toggleSidebar')
  await t.cmd('history')
  await until(() => !document.getElementById('sidebar').hidden && document.querySelector('#history.open'))
})

/** Chooses a version, and returns where the blocks that are in both stood after every frame, as far as it changed. */
const watch = (row) => t.page.evaluate((k) => new Promise((done) => {
  const blocks = () => {
    const box = document.getElementById('content').getBoundingClientRect()
    const out = {}
    for (const el of document.querySelector('#write').children) {
      const r = el.getBoundingClientRect()
      if (r.bottom > box.top && r.top < box.bottom) out[el.textContent.slice(0, 12)] = [r.left, r.top, r.height]
    }
    return out
  }
  const began = performance.now()
  const moved = []
  let last = blocks()
  // After the frame has been painted.
  const { port1, port2 } = new MessageChannel()
  port1.onmessage = () => {
    const now = blocks()
    const by = Math.max(0, ...Object.keys(now).filter((x) => last[x]).flatMap((x) => now[x].map((v, i) => Math.abs(v - last[x][i]))))
    const kept = Object.keys(now).filter((x) => last[x]).length
    if (by > 0.02 || !kept) moved.push(`${Math.round(performance.now() - began)} ms: ${kept ? by.toFixed(3) : 'elsewhere'}`)
    last = now
    if (performance.now() - began < 900) requestAnimationFrame(() => port2.postMessage(0))
    else done({ moved, kept: kept || 0 })
  }
  document.querySelectorAll('.history-list button')[k].click()
  requestAnimationFrame(() => port2.postMessage(0))
}), row)

const many = (word) => '# 长文\n\n' + Array.from({ length: 120 }, (_, i) => `## 第 ${i} 节\n\n${'这里是一些普通的文字，用来把一行写满。'.repeat(1 + i % 5)} $x_${i}^2$。\n\n第 ${i} 段，${i % 9 === 4 ? word : '不变'}。\n\n\`\`\`js\nconst a${i} = 1\n\`\`\`\n\n| 甲 | 乙 |\n| --- | --- |\n| ${i} | 一格 |\n`).join('\n')
const few = (n) => '# 短文\n\n' + Array.from({ length: n }, (_, i) => `第 ${i} 段。`).join('\n\n') + '\n'
await step('the text stands still while one version after the other is chosen', { files: { 'long.md': many('现在'), 'short.md': few(3), 'pic.png': png }, open: 'long.md', settings: { sidebarVisible: true, sidebarMode: 'files' } }, async () => {
  seed('long.md', [many('早先'), 1], [many('以前'), 3])
  // One with a scroll bar, one without.
  seed('short.md', [few(3).replace('第 1 段', '第 1 段落'), 1], [few(3) + few(33).split('\n\n').slice(4).join('\n\n'), 3])
  await openPanel()
  assert.equal(await t.page.evaluate(() => !!document.querySelector('.md-long')), true)
  for (const section of [40, 76]) {
    // Not at a whole pixel.
    await t.page.evaluate((n) => { const h = [...document.querySelectorAll('#write > h2')].find((x) => x.textContent.includes(`第 ${n} 节`)); document.getElementById('content').scrollTop += h.getBoundingClientRect().top - 190.4 }, section)
    await t.page.waitForTimeout(500)
    for (const row of [1, 2, 1, 0]) assert.deepEqual((await watch(row)).moved, [], `section ${section}, row ${row}`)
  }
  await t.page.locator('.file-node', { hasText: 'short' }).click()
  await until(() => window.__app.name === 'short.md' && document.querySelectorAll('.history-list button').length === 3)
  for (const row of [1, 2, 1, 0]) assert.deepEqual((await watch(row)).moved, [], `short, row ${row}`)
  // At the very top the bar covers no text, and the first change is not below it either.
  await version(1)
  const [bar, first] = await t.page.evaluate(() => ['#version-bar', '#write > h1'].map((x) => document.querySelector(x).getBoundingClientRect()).map((r, i) => (i ? r.top : r.bottom)))
  assert.ok(first >= bar, `${first} ${bar}`)
})

await step('works from source mode, and with several documents', { settings: { sidebarVisible: true, sidebarMode: 'files' } }, async () => {
  seed('a.md', [old, 2])
  seed('b.md', ['# 乙\n\n从前\n', 30])
  await t.cmd('sourceMode')
  await openPanel()
  await version(1)
  assert.equal(await t.page.locator('#source').isHidden(), true)
  await t.press('Escape')
  await live()
  assert.equal(await t.page.locator('#source').isVisible(), true)
  await version(1)
  await t.page.locator('.version-restore').click()
  // The present text is kept first, which takes a moment.
  await until((x) => !window.__app.version && window.__app.editor.getText() === x, old)
  await t.press('Control+z')
  assert.equal(await t.text(), now)
  // Another file: the list is about that one.
  await version(1)
  await t.page.locator(`.file-node[title$="b.md"]`).dblclick()
  await until(() => window.__app.name === 'b.md' && document.querySelectorAll('.history-list button').length === 2)
  await version(1)
  assert.deepEqual((await marks())['text-gone'], ['从前'])
  await t.press('Control+Tab')
  await until(() => window.__app.name === 'a.md' && !window.__app.version && !window.__app.editor.view.dom.isConnected === false)
  assert.equal(await t.text(), now)
  // By the menu of the side bar.
  await t.cmd('history')
  await until(() => !document.querySelector('#history.open'))
  await t.app.evaluate(({ ipcMain }) => { ipcMain.removeHandler('popup-menu'); ipcMain.handle('popup-menu', () => 'history') })
  await t.page.locator(`.file-node[title$="b.md"]`).click({ button: 'right' })
  await until(() => window.__app.name === 'b.md' && !!document.querySelector('#history.open'))
})

await step('another program: the text from before is kept, and news waits for the present', {}, async () => {
  writeFileSync(at('a.md'), now + '\n别人写的\n')
  await until(() => window.__app.editor.getText().includes('别人写的'))
  await until(() => window.__app.file.mtime > 0)
  await openPanel()
  await until(() => document.querySelectorAll('.history-list button').length === 2)
  await version(1)
  assert.equal(await t.page.evaluate(() => window.__app.version.text), now)
  writeFileSync(at('a.md'), now + '\n又写了\n')
  await until(() => !!window.__app.tab.later.at(-1)?.file)
  assert.ok(await t.page.evaluate(() => !!window.__app.version))
  await t.press('Escape')
  await until(() => window.__app.editor.getText().includes('又写了'))
  // Deleted while a version is in view: the text is still there, and unsaved.
  await version(1)
  renameSync(at('a.md'), at('weg.txt'))
  await until(() => window.__app.tab.later.at(-1)?.file === null)
  await t.press('Escape')
  await live()
  assert.equal(await t.text(), now + '\n又写了\n')
  assert.equal(await t.page.evaluate(() => window.__app.dirty), true)
})

await step('versions go along when a file is renamed, and know the names of pictures', { files: { ...files, 'p.md': '# 图\n\n## 甲\n\n![](image_md/甲-1-x.png)\n', 'image_md/甲-1-x.png': png }, open: 'p.md', settings: { sidebarVisible: true, sidebarMode: 'files' } }, async () => {
  await t.caret('甲', 1)
  await t.type('乙')
  await t.cmd('save')
  await until(() => !window.__app.dirty)
  const name = readdirSync(at('image_md'))[0]
  assert.notEqual(name, '甲-1-x.png')
  await openPanel()
  await version(1)
  await until(() => document.querySelector('#write .md-image img')?.naturalWidth === 1)
  assert.ok(await t.page.evaluate((x) => window.__app.version.text.includes(x) && window.__app.version.text.includes('## 甲\n'), name))
  await t.page.evaluate((p) => window.__app.sidebar.op('rename', p, 'q.md'), at('p.md'))
  await until(() => window.__app.name === 'q.md')
  assert.equal(await t.page.evaluate(() => !!window.__app.version), true)
  await t.press('Escape')
  await live()
  await until(() => document.querySelectorAll('.history-list button').length === 2)
  await keeps('q.md', 1)
  assert.equal(kept('p.md'), 0)
})

await step('closing the window from a version asks about unsaved text', {}, async () => {
  seed('a.md', [old, 2])
  await t.press('Control+End')
  await t.type('没存')
  await openPanel()
  await version(2)
  await t.answer(2, 0)
  await t.app.evaluate(({ dialog }) => { globalThis.__asked = 0; const before = dialog.showMessageBox; dialog.showMessageBox = async (...a) => { globalThis.__asked++; return before(...a) } })
  await t.cmd('requestClose')
  await live()
  assert.equal(await t.app.evaluate(() => globalThis.__asked), 1)
  assert.equal(await t.text(), now.trimEnd() + '没存\n')
})

await step('the preferences turn it off and clear it', { settings: { keepHistory: false } }, async () => {
  seed('a.md', [old, 2])
  await t.press('Control+End')
  await t.type('一')
  await t.cmd('save')
  await until(() => !window.__app.dirty)
  await keeps('a.md', 1)
  await openPanel()
  assert.match(await t.page.locator('.history-list p').textContent(), /关闭/)
  const [prefs] = await Promise.all([t.app.waitForEvent('window'), t.cmd('preferences')])
  await prefs.waitForSelector('#clear-history:enabled')
  assert.match(await prefs.locator('#history-size').textContent(), /占用 1 KB/)
  await t.answer(0)
  await prefs.locator('#clear-history').click()
  await prefs.waitForSelector('#clear-history:disabled')
  assert.equal(kept('a.md'), 0)
})

process.exitCode = failed ? 1 : 0
