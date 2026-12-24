/** Files that others change, hold or move while they are open, and pictures that belong to more than one document. */
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { assert, start } from './harness.mjs'

let t
const at = (...n) => join(t.work, ...n)
const read = (name) => readFileSync(at(name), 'utf8')
const tree = (dir = '.') => readdirSync(at(dir), { recursive: true }).map((x) => x.replaceAll('\\', '/')).sort()
const wait = (ms) => t.page.waitForTimeout(ms)
const until = (fn, arg) => t.page.waitForFunction(fn, arg)
const dirty = () => t.page.evaluate(() => window.__app.dirty)
const toast = (text) => until((x) => [...document.querySelectorAll('.md-toast')].some((e) => e.innerText.includes(x)), text)
/** Answers with these buttons in turn, then with the one that cancels, and keeps the questions. */
const answers = (...list) => t.app.evaluate(({ dialog }, all) => {
  globalThis.__asked = []
  dialog.showMessageBox = async (_w, o) => { globalThis.__asked.push(`${o.message} ${o.detail ?? ''}`); return { response: all.shift() ?? o.cancelId ?? 0, checkboxChecked: false } }
}, list)
const asked = () => t.app.evaluate(() => globalThis.__asked)
const binned = () => t.app.evaluate(({ shell }) => { shell.trashItem = async (p) => { process.getBuiltinModule('fs').rmSync(p, { recursive: true }) } })
const save = (o) => t.page.evaluate((x) => window.__app.save(x), o)
const open = async (name) => { await t.page.evaluate((p) => window.__app.openPath(p), at(name)); await until((p) => window.__app.file.path === p, at(name)) }
const op = (kind, name, arg) => t.page.evaluate(([a, b, c]) => window.__app.sidebar.op(a, b, c), [kind, at(name), arg])
const svg = (w) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="10"><rect width="100%" height="100%" fill="teal"/></svg>`
/** The widths of the pictures in the text; 0 for one that is not there. */
const widths = () => t.page.evaluate(async () => {
  const all = [...document.querySelectorAll('#write .md-image img')]
  await Promise.all(all.map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r }))))
  return all.map((i) => i.naturalWidth)
})
const powershell = (script) => spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: ['ignore', 'pipe', 'ignore'] })

/** `2/2` runs every second step, beginning with the second. */
const [part, parts] = (process.argv[2] ?? '1/1').split('/').map(Number)
let count = 0
const step = async (name, options, fn) => {
  if (count++ % parts !== part - 1) return
  t = await start({ files: { 'a.md': '# 一\n\n正文\n' }, open: 'a.md', ...options })
  try { await fn(); assert.deepEqual(t.errors.splice(0), []); console.log(`  ok    outside › ${name}`) } catch (e) {
    process.exitCode = 1
    await t.shot(`FAIL-outside-${name.replace(/\W+/g, '_')}`).catch(() => {})
    console.log(`  FAIL  outside › ${name}\n        ${String(e.message).split('\n').slice(0, 20).join('\n        ')}`)
  }
  await t.close()
}

await step('a file that another program holds is not taken for deleted', {}, async () => {
  await answers()
  const p = powershell(`$s=[IO.File]::Open('${at('a.md')}','Create','Write','None'); $b=[Text.Encoding]::UTF8.GetBytes('new'); $s.Write($b,0,3); $s.Flush($true); 'x'; Start-Sleep -Milliseconds 1000; $s.Close()`)
  await new Promise((r) => p.stdout.once('data', r))
  await wait(700)
  assert.equal(await t.text(), '# 一\n\n正文\n')
  assert.equal(await dirty(), false)
  await until(() => window.__app.editor.getText() === 'new')
  assert.equal(await dirty(), false)
  assert.deepEqual(await asked(), [])
})
await step('one that is deleted and written anew asks only about what was typed', {}, async () => {
  await answers(0)
  rmSync(at('a.md'))
  await toast('已被删除或移动')
  writeFileSync(at('a.md'), '# 新的\n')
  await until(() => window.__app.editor.getText() === '# 新的\n')
  assert.equal(await dirty(), false)
  assert.deepEqual(await asked(), [])
  rmSync(at('a.md'))
  await until(() => window.__app.dirty)
  await t.caret('新的', 2)
  await t.type('X')
  writeFileSync(at('a.md'), '# 又是新的\n')
  await until(() => window.__app.tab.gone === false)
  await wait(100)
  assert.equal(await t.text(), '# 新的X\n')
  assert.equal((await asked()).length, 1)
})
await step('a folder that was renamed elsewhere does not come back by saving', { files: { 'p/q/a.md': '# 一\n\n正文\n', 'x.md': '' }, open: 'p/q/a.md' }, async () => {
  await answers()
  renameSync(at('p/q'), at('p/neu'))
  await t.caret('正文', 2)
  await t.type('X')
  assert.equal(await save({ quiet: true }), false)
  assert.deepEqual(tree('p'), ['neu', 'neu/a.md'])
  assert.equal(await dirty(), true)
  await toast('已被删除或移动')
  // Who has been told may bring it back.
  await save()
  assert.equal(read('p/q/a.md'), '# 一\n\n正文X\n')
})
await step('and somebody who has not heard of it is asked first', { files: { 'p/q/a.md': '# 一\n\n正文\n' }, open: 'p/q/a.md' }, async () => {
  await answers(1)
  renameSync(at('p/q'), at('p/neu'))
  await t.caret('正文', 2)
  await t.type('X')
  await t.saveTo(at('p/neu/a.md'))
  await save()
  assert.match((await asked()).join(), /已不在原来的位置/)
  assert.deepEqual(tree('p'), ['neu', 'neu/a.md'])
  assert.equal(read('p/neu/a.md'), '# 一\n\n正文X\n')
  assert.equal(await dirty(), false)
})
await step('renaming finds the document whatever the capitals it was opened with', { files: { 'README.md': 'text\n' }, open: 'readme.md' }, async () => {
  await op('rename', 'README.md', 'neu.md')
  await until(() => window.__app.file.path.endsWith('neu.md'))
  await t.caret('text', 4)
  await t.type('X')
  await save()
  assert.deepEqual(tree(), ['neu.md'])
  assert.equal(read('neu.md'), 'textX\n')
})
await step('unsaved text is recovered under the new name', {}, async () => {
  await t.caret('正文', 2)
  await t.type('X')
  await t.page.evaluate(() => window.__app.draftSoon.flush())
  await op('rename', 'a.md', 'neu.md')
  await wait(300)
  const { dir } = t
  await t.close({ keep: true })
  t = await start({ reuse: { dir }, settings: null })
  assert.equal(await t.text(), '# 一\n\n正文X\n')
  await save()
  assert.deepEqual(tree(), ['neu.md'])
  assert.equal(read('neu.md'), '# 一\n\n正文X\n')
})
await step('a file renamed while it is being saved keeps its new name', {}, async () => {
  await t.app.evaluate(() => {
    const fs = process.getBuiltinModule('node:fs/promises')
    const real = fs.writeFile
    fs.writeFile = async (p, d, o) => { if (/\.md$/.test(String(p))) await new Promise((r) => setTimeout(r, 300)); return real(p, d, o) }
    process.getBuiltinModule('node:module').syncBuiltinESMExports()
  })
  await t.caret('正文', 2)
  await t.type('X')
  await t.page.evaluate((p) => { const saved = window.__app.save(); return Promise.all([saved, window.__app.sidebar.op('rename', p, 'neu.md')]) }, at('a.md'))
  assert.equal(await t.page.evaluate(() => window.__app.file.path), at('neu.md'))
  assert.deepEqual(tree(), ['neu.md'])
  assert.equal(read('neu.md'), '# 一\n\n正文X\n')
  await t.type('Y')
  await save()
  assert.deepEqual(tree(), ['neu.md'])
})
await step('names that differ in capitals can be two files', {}, async () => {
  mkdirSync(at('c'))
  if (spawnSync('fsutil', ['file', 'setCaseSensitiveInfo', at('c'), 'enable']).status) { console.log('        (no such folders here)'); return }
  writeFileSync(at('c/note.md'), 'small')
  writeFileSync(at('c/Note.md'), 'capital')
  await op('rename', 'c/note.md', 'Note.md')
  assert.deepEqual(tree('c'), ['Note.md', 'note.md'])
  assert.equal(read('c/Note.md'), 'capital')
  // Where they are one, the capitals can be changed.
  await op('rename', 'a.md', 'A.md')
  assert.ok(tree().includes('A.md'))
})
await step('a name keeps its extension, and a link makes no file that Windows would hide', { settings: { sidebarVisible: true, fileView: 'tree' } }, async () => {
  await t.page.evaluate((p) => { void window.__app.sidebar.rename({ path: p, name: 'a.md', isDir: false }) }, at('a.md'))
  await t.page.locator('.file-rename').fill('v1.2')
  await t.press('Enter')
  await until(() => window.__app.file.path.endsWith('v1.2.md'))
  await answers(0, 0)
  const follow = (href) => t.page.evaluate((h) => window.cinnabar.openExternal(h, window.__app.file.path), href)
  await follow('笔记：计划.md')
  await follow('笔记:计划.md')
  await wait(200)
  assert.deepEqual(tree(), ['v1.2.md', '笔记：计划.md'])
  writeFileSync(at('100%.md'), 'percent\n')
  await follow('100%.md')
  await until(() => window.__app.editor.getText() === 'percent\n')
})
await step('bytes that are not UTF-8 stay as they are', {}, async () => {
  const gbk = Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0x0a])
  const text = Buffer.concat([Buffer.from(`# 一段中文\n\n${'后面被别的程序加了一行。'.repeat(9)}正文\n\n`), gbk])
  writeFileSync(at('b.md'), text)
  await open('b.md')
  await t.caret('正文', 2)
  await t.type('X')
  await save()
  assert.deepEqual(readFileSync(at('b.md')), Buffer.concat([Buffer.from(`# 一段中文\n\n${'后面被别的程序加了一行。'.repeat(9)}正文X\n\n`), gbk]))
  // Also in a block that is edited, and in the text that is kept.
  await t.page.evaluate(() => { const { view } = window.__app.editor; view.dispatch(view.state.tr.insertText('Y', view.state.doc.content.size - 1)) })
  await save()
  assert.deepEqual(readFileSync(at('b.md')).subarray(-6), Buffer.concat([gbk.subarray(0, 4), Buffer.from('Y\n')]))
  const kept = await t.page.evaluate(async (p) => { const { versions } = await window.cinnabar.versions(p); return window.cinnabar.versionText(p, versions.at(-1).id) }, at('b.md'))
  assert.equal(kept.charCodeAt(kept.length - 2), 0xdcc4)
})
await step('a name on the command line is looked for where the command was given', { files: { 'n/a.md': '![](p.svg)\n', 'n/p.svg': svg(21) }, open: undefined, args: ['a.md'], cwd: 'n' }, async () => {
  assert.equal(await t.page.evaluate(() => window.__app.file.path), at('n', 'a.md'))
  assert.deepEqual(await widths(), [21])
})
await step('pictures with very long paths are shown', {}, async () => {
  const folder = 'f'.repeat(120)
  mkdirSync(at(folder, folder), { recursive: true })
  writeFileSync(at(folder, folder, 'p.svg'), svg(22))
  writeFileSync(at('b.md'), `![](${folder}/${folder}/p.svg)\n`)
  await open('b.md')
  assert.deepEqual(await widths(), [22])
})

// Pictures ------------------------------------------------------------------------------------------

await step('saving leaves the names of pictures that others show', {
  files: { 'index.md': '![](w/image_md/T-1.svg)\n', 'w/a.md': '# T\n\n![](image_md/T-1.svg)\n\n![](image_md/T-2.svg)\n\n![](image_md/T-3.svg)\n\n![](image_md/T-4.svg)\n', 'w/export.html': '<img src="image_md/T-2.svg">', 'w/sub/b.md': '![](<../image_md/T-3.svg>)\n',
    // Another picture of the same name.
    'other/c.md': '![](image_md/T-4.svg)\n', 'other/image_md/T-4.svg': svg(9), ...Object.fromEntries([1, 2, 3, 4].map((n) => [`w/image_md/T-${n}.svg`, svg(20 + n)])) },
  open: 'w/a.md'
}, async () => {
  await t.page.evaluate((p) => window.__app.sidebar.setFolder(p), at())
  await t.caret('T', 1)
  await t.type('x')
  await save()
  assert.deepEqual(tree('w/image_md'), ['T-1.svg', 'T-2.svg', 'T-3.svg', 'Tx-4.svg'])
  assert.deepEqual(await widths(), [21, 22, 23, 24])
})
await step('and of those that unsaved text shows', { files: { 'a.md': '# T\n\n![](image_md/T-1.svg)\n', 'b.md': '# B\n\nb\n', 'image_md/T-1.svg': svg(21) } }, async () => {
  await open('b.md')
  await t.caret('b', 1)
  await t.page.evaluate(() => { const { view } = window.__app.editor; view.dispatch(view.state.tr.insertText('![](image_md/T-1.svg)')) })
  await open('a.md')
  await t.caret('T', 1)
  await t.type('x')
  await save()
  await open('b.md')
  await save()
  assert.deepEqual(await widths(), [21])
  assert.deepEqual(tree('image_md'), ['T-1.svg'])
})
await step('moving a document takes its pictures along, and none away from others', {
  files: { 'a.md': '---\ntypora-copy-images-to: pics\n---\n\n# T\n\n![](pics/T-1.svg)\n', 'pics/T-1.svg': svg(21), 'sub/b.md': '![](../pics/T-1.svg)\n', 'new.svg': svg(22) }
}, async () => {
  mkdirSync(at('d'))
  await t.page.evaluate((p) => window.__app.sidebar.setFolder(p), at())
  await t.caret('![', 0)
  await t.page.evaluate((p) => window.__app.images.insertPaths([p]), at('new.svg'))
  assert.equal(await dirty(), true)
  await op('move', 'a.md', at('d'))
  await until(() => /\\d\\a\.md$/.test(window.__app.file.path))
  await save()
  assert.deepEqual((await widths()).sort(), [21, 22])
  assert.equal(tree('d/pics').length, 2)
  assert.deepEqual(tree('pics'), ['T-1.svg'])
})
await step('commands for a picture mean the one that is shown', { files: { 'static/p.svg': svg(25), 'q.svg': svg(26), 'a.md': '# a\n' } }, async () => {
  await binned()
  await answers(0)
  // The same address leads to another file if one does not know of the setting.
  const address = at('q.svg').slice(2)
  const twin = join(at('static'), address)
  mkdirSync(dirname(twin), { recursive: true })
  copyFileSync(at('static/p.svg'), twin)
  await t.load(`---\ntypora-root-url: ./static\n---\n\n![](${address.replaceAll('\\', '/')})\n`)
  assert.deepEqual(await widths(), [25])
  await t.caret('![', 3)
  await t.cmd('imageDelete')
  await until(() => !window.__app.editor.getText().includes('!['))
  assert.equal(existsSync(at('q.svg')), true)
  assert.equal(existsSync(twin), false)
  assert.ok((await asked())[0].includes(twin))
})
await step('cleaning up looks into hidden files, and stops at one it cannot read', {
  files: { 'a.md': '![](image_md/used.svg)\n', '.draft.md': '![](image_md/dot.svg)', '.old/x.md': '![](../image_md/old.svg)', 'b.md': '![](image_md/held.svg)', ...Object.fromEntries(['used', 'dot', 'old', 'held', 'left'].map((n) => [`image_md/${n}.svg`, svg(9)])) }
}, async () => {
  await binned()
  await answers(0, 0)
  const p = powershell(`$s=[IO.File]::Open('${at('b.md')}','Open','ReadWrite','None'); 'x'; Start-Sleep 20; $s.Close()`)
  await new Promise((r) => p.stdout.once('data', r))
  await t.page.evaluate(() => window.__app.images.clean())
  await toast('无法读取“b.md”')
  assert.equal(tree('image_md').length, 5)
  p.kill()
  await new Promise((r) => p.once('exit', r))
  await wait(100)
  await t.page.evaluate(() => window.__app.images.clean())
  assert.deepEqual(tree('image_md'), ['dot.svg', 'held.svg', 'old.svg', 'used.svg'])
})
await step('names with signs that mean something in an address', { settings: { imageEscapeUrl: false }, files: { 'a.md': '# T\n\ntext\n', 'p/C# 100% x.svg': svg(27), 'p/a&amp;b.svg': svg(28), 'p/R&D.svg': svg(29) } }, async () => {
  await t.caret('text', 4)
  await t.page.evaluate((list) => window.__app.images.insertPaths(list), ['C# 100% x', 'a&amp;b', 'R&D'].map((n) => at('p', n + '.svg')))
  assert.deepEqual(await widths(), [27, 28, 29])
  assert.match(await t.text(), /-3-R&D\.svg/)
})
