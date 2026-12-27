/** Files get other names and places while documents lead to them, and other things happen meanwhile: what a text leads to stays what it was. */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { assert, start } from './harness.mjs'

const iconv = createRequire(import.meta.url)('iconv-lite')
const svg = (width) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="10"><rect width="100%" height="100%" fill="teal"/></svg>`
let t
const at = (...p) => join(t.work, ...p)
const read = (p) => readFileSync(at(p), 'utf8')
const until = (f, x) => t.page.waitForFunction(f, x, { timeout: 6000 })
/** The file says what is wanted. */
const says = async (p, wanted) => { for (let i = 0; i < 80 && !wanted.test(existsSync(at(p)) ? read(p) : ''); i++) await t.page.waitForTimeout(50); assert.match(read(p), wanted) }
const show = async (name) => { await t.page.evaluate((p) => window.__app.openPath(p), at(name)); await until((p) => window.__app.file.path === p && !window.__app.tab.left, at(name)) }
const settled = () => t.page.evaluate(async () => { await window.__app.following; await window.__app.inTurn(async () => {}); while (window.__app.saving) await window.__app.saving })
const op = async (...args) => { await t.page.evaluate((args) => window.__app.sidebar.op(...args), args); await settled() }
const rename = (from, to) => op('rename', at(from), to)
const save = () => t.page.evaluate(() => window.__app.save())
const toasts = () => t.page.evaluate(() => [...document.querySelectorAll('.md-toast')].map((x) => x.textContent).join(' '))
const widths = () => t.page.evaluate(async () => {
  const all = [...document.querySelectorAll('#write .md-image img')]
  await Promise.all(all.map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r }))))
  return all.map((i) => i.naturalWidth)
})
/** From the beginning of one paragraph to that of another. */
const select = (a, b) => t.page.evaluate(([a, b]) => {
  const { view } = window.__app.editor
  let [from, to] = [-1, -1]
  view.state.doc.descendants((n, p) => { if (n.isTextblock) { if (n.textContent === a) from = p + 1; if (n.textContent === b) to = p + 1 } })
  view.focus()
  view.dispatch(view.state.tr.setSelection(view.state.selection.constructor.create(view.state.doc, from, to)))
}, [a, b])
const step = async (label, options, work) => {
  t = await start({ ...options, settings: { sidebarVisible: true, linksOnMove: 'always', autoSave: false, ...options.settings } })
  try {
    await t.page.evaluate((p) => window.__app.sidebar.setFolder(p), t.work)
    await work()
    if (t.errors.length) throw new Error(t.errors.splice(0).join('\n'))
    console.log(`  ok    following › ${label}`)
  } catch (e) { console.log(`  FAIL  following › ${label}\n        ${String(e.stack ?? e).split('\n').slice(0, 24).join('\n        ')}`); process.exitCode = 1 } finally { await t.close() }
}
const three = '# 甲\n\n## 概述\n\n第一张\n\n![](asset/甲/image/概述-1.svg)\n\n第二张\n\n![](asset/甲/image/概述-2.svg)\n\n文\n'
const pics = (dir = '') => ({ [`${dir}asset/甲/image/概述-1.svg`]: svg(11), [`${dir}asset/甲/image/概述-2.svg`]: svg(12) })

const steps = [
  () => step('a picture that was cut out is the same one in another document, whatever the save has called it', { files: { '甲.md': three, ...pics(), '乙.md': '# 乙\n\n文\n', '另/丙.md': '# 丙\n\n文\n' }, open: '甲.md' }, async () => {
    await select('第一张', '第二张')
    await t.press('Control+x')
    await save()
    for (const doc of ['乙.md', '另/丙.md']) {
      await show(doc)
      await t.press('Control+End', 'Control+v')
      await until(() => document.querySelector('#write .md-image img')?.naturalWidth)
      assert.deepEqual(await widths(), [11], doc)
      await save()
      await show('甲.md')
      assert.deepEqual(await widths(), [12])
    }
  }),
  () => step('one that an open document in a folder far away shows is not taken from it', { files: { '一/稿/甲.md': three, ...pics('一/稿/'), '二/稿/乙.md': '# 乙\n\n文\n' }, open: '一/稿/甲.md' }, async () => {
    await t.page.evaluate((p) => window.__app.sidebar.setFolder(p), at('一'))
    await select('第一张', '第二张')
    await t.press('Control+x')
    await show('二/稿/乙.md'); await t.press('Control+End', 'Control+v'); await save()
    await show('一/稿/甲.md'); await save()
    await t.page.evaluate(() => window.__app.images.clean())
    await show('二/稿/乙.md')
    assert.deepEqual(await widths(), [11])
    assert.ok(/一\/稿\/asset/.test(decodeURIComponent(read('二/稿/乙.md'))))
  }),
  () => step('a picture that gets another place: every document that shows it follows, and one step back leads there too', {
    files: { '甲.md': '# 甲\n\n![](p/a.svg)\n\n中间\n\n![](p/a.svg)\n\n[a](p/a.svg)\n', '乙.md': '# 乙\n\n![](p/a.svg)\n', 'p/a.svg': svg(11) }, open: '甲.md', settings: { linksOnMove: 'ask' }
  }, async () => {
    await t.caret('中间', 2); await t.type('字')
    mkdirSync(at('图'))
    await t.saveTo(at('图', 'b.svg'))
    await t.page.locator('#write .md-image').first().click()
    const { message } = await t.asks(0, () => t.cmd('imageMoveTo'))
    assert.match(message, /1 篇文档也用到这张图片/)
    await settled()
    const now = '# 甲\n\n![](图/b.svg)\n\n中间字\n\n![](图/b.svg)\n\n[a](图/b.svg)\n'
    assert.equal(await t.text(), now)
    await says('乙.md', /!\[\]\(图\/b\.svg\)/)
    // The document itself is right at once, but what was typed is not in it yet.
    assert.equal(read('甲.md'), now.replace('字', ''))
    await t.press('Control+z')
    assert.equal(await t.text(), now.replace('字', ''))
    await until(() => [...document.querySelectorAll('#write .md-image img')].every((x) => x.naturalWidth === 11))
    // Whoever wants to delete the file is told who shows it.
    await t.page.locator('#write .md-image').first().click()
    const { message: what, detail } = await t.asks(1, () => t.cmd('imageDelete'))
    assert.match(`${what} ${detail}`, /还有 1 处/)
    assert.match(`${what} ${detail}`, /乙/)
    assert.ok(existsSync(at('图/b.svg')))
  }),
  () => step('the text kept for a crash follows as well, and so does an earlier version in view', {
    files: { '甲.md': '# 甲\n\n![](asset/甲/image/a.svg)\n\n见[乙](乙.md)。\n\n文\n', 'asset/甲/image/a.svg': svg(11), '乙.md': '# 乙\n', '丁.md': '# 丁\n' }, open: '甲.md'
  }, async () => {
    await t.caret('文', 1); await t.type('第二次'); await save()
    await t.type('没保存')
    await show('丁.md')
    const drafts = join(t.profile, 'drafts')
    const draft = () => readdirSync(drafts).map((f) => JSON.parse(readFileSync(join(drafts, f), 'utf8'))).find((x) => /没保存/.test(x.content))
    for (let i = 0; i < 80 && !draft(); i++) await t.page.waitForTimeout(50)
    await rename('甲.md', '丙.md'); await rename('乙.md', '戊.md')
    for (let i = 0; i < 80 && !/戊\.md/.test(draft().content); i++) await t.page.waitForTimeout(50)
    const { content, path, of } = draft()
    assert.deepEqual([content.match(/\(.*?\)/g), path], [['(asset/丙/image/a.svg)', '(戊.md)'], at('丙.md')])
    await show('丙.md')
    assert.equal(of.mtime, await t.page.evaluate(() => window.__app.file.mtime))
    await save()
    await t.page.evaluate(async () => { const a = window.__app; await a.inTurn(() => a.openHistory(true)); const { versions } = await window.cinnabar.versions(a.file.path); await a.showVersion(versions.at(-1)) })
    await rename('丙.md', '己.md'); await rename('戊.md', '庚.md')
    await t.page.evaluate(() => window.__app.inTurn(() => window.__app.restore()))
    await until(() => !window.__app.version)
    assert.deepEqual((await t.text()).match(/\(.*?\)/g), ['(asset/己/image/a.svg)', '(庚.md)'])
    assert.deepEqual(await widths(), [11])
  }),
  () => step('news of another program and a link that follows do not get into each other\'s way', { files: { '甲.md': '# 甲\n\n见[乙](乙.md)。\n\n文\n', '乙.md': '# 乙\n', '丁.md': '# 丁\n' }, open: '甲.md', settings: { autoSave: true } }, async () => {
    await show('丁.md')
    writeFileSync(at('甲.md'), read('甲.md') + '\n外来的一段。\n')
    await until(() => window.__app.tabs[0].later.length)
    await rename('乙.md', '丙.md')
    await says('甲.md', /丙\.md/)
    await show('甲.md')
    await until(() => /外来的一段/.test(window.__app.editor.getText()))
    await t.caret('文', 1); await t.type('后来写的')
    await says('甲.md', /丙\.md[^]*后来写的\n\n外来的一段/)
  }),
  () => step('only the address changes in a file that is no clean text, or nothing and somebody is told', {
    files: {
      '看.md': '# 看\n', 'b.md': '# b\n', '大.md': `[b](b.md)\n\n![](data:image/png;base64,${'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB'.repeat(180_000)})\n`,
      '旧.md': iconv.encode('# 说明\n\n这是一份老文档，用记事本写的。\n\n见[b](b.md)。\n', 'gb18030'),
      '混.md': Buffer.concat([iconv.encode('# 日志\n\n第一天写的内容，记事本。\n\n见[b](b.md)。\n\n', 'gb18030'), Buffer.from('第二天由脚本追加的内容：温度正常。\n')])
    }, open: '看.md'
  }, async () => {
    const mixed = readFileSync(at('混.md'))
    await rename('b.md', 'c.md')
    assert.equal(iconv.decode(readFileSync(at('旧.md')), 'gb18030'), '# 说明\n\n这是一份老文档，用记事本写的。\n\n见[b](c.md)。\n')
    assert.ok(read('大.md').startsWith('[b](c.md)'))
    assert.ok(readFileSync(at('混.md')).equals(mixed))
    assert.match(await toasts(), /混/)
  }),
  () => step('a file that cannot be written is told of, and its tab goes on saying so', { files: { '甲.md': '见[乙](乙.md)。\n', '乙.md': '# 乙\n', '丁.md': '# 丁\n' }, open: '甲.md' }, async () => {
    await show('丁.md')
    chmodSync(at('甲.md'), 0o444)
    await rename('乙.md', '丙.md')
    assert.match(await toasts(), /“甲\.md”的文件写不进去/)
    assert.equal(await t.page.evaluate(() => window.__app.isUnsaved(window.__app.tabs[0])), true)
    await show('甲.md')
    assert.equal(await t.text(), '见[乙](丙.md)。\n')
    chmodSync(at('甲.md'), 0o666)
    await t.answer(0); await save()
    assert.equal(read('甲.md'), '见[乙](丙.md)。\n')
  }),
  () => step('the folder named in the front matter is found from the new place', {
    files: { '稿/甲.md': '---\ntypora-root-url: ../静态\n---\n\n![](/img/a.svg)\n\n文\n', '静态/img/a.svg': svg(11), '归档/深/丁.md': '# 丁\n' }, open: '稿/甲.md'
  }, async () => {
    assert.deepEqual(await widths(), [11])
    await op('move', at('稿/甲.md'), at('归档/深'))
    await says('归档/深/甲.md', /typora-root-url: \.\.\/\.\.\/静态\n/)
    await until(() => document.querySelector('#write .md-image img')?.naturalWidth === 11)
    assert.ok(!await t.page.evaluate(() => window.__app.dirty))
  }),
  () => step('pictures stay on the page while their files move', { files: { '甲.md': three, ...pics(), '子/丁.md': '# 丁\n' }, open: '甲.md' }, async () => {
    await widths()
    await t.page.evaluate(() => { window.imgs = [...document.querySelectorAll('#write .md-image img')] })
    const same = () => t.page.evaluate(() => { const all = [...document.querySelectorAll('#write .md-image img')]; return all.length === window.imgs.length && all.every((x, i) => x === window.imgs[i] && x.naturalWidth) })
    await rename('甲.md', '乙.md')
    assert.match(await t.text(), /asset\/乙\/image/)
    assert.ok(await same(), 'after a rename')
    await op('move', at('乙.md'), at('子'))
    assert.ok(await same(), 'after a move')
    await t.saveTo(at('丙.md'))
    await t.cmd('saveAs')
    await until(() => window.__app.name === '丙.md' && !window.__app.saving && /asset\/丙/.test(window.__app.editor.getText()))
    assert.deepEqual(await widths(), [11, 12])
    assert.deepEqual([existsSync(at('asset/丙/image/概述-1.svg')), existsSync(at('子/asset/乙/image/概述-1.svg'))], [true, true])
  })
]
const [part, of] = (process.argv[2] ?? '1/1').split('/').map(Number)
for (const [i, run] of steps.entries()) if (i % of === part - 1) await run()
