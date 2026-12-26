/** Inserted images: folder, names, renaming on save, documents that change place. */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, start, suite } from './harness.mjs'

/** A picture whose width tells which one it is. */
const svg = (width) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="10"><rect width="100%" height="100%" fill="teal"/></svg>`
const list = (t, dir = 'image_md') => (existsSync(join(t.work, dir)) ? readdirSync(join(t.work, dir)).sort() : [])
const disk = (t, name) => readFileSync(join(t.work, name), 'utf8').replace(/\r\n/g, '\n')
const add = (t, ...names) => t.page.evaluate((paths) => window.__app.images.insertPaths(paths), names.map((n) => join(t.work, n)))
const paste = (t) => t.page.evaluate(async () => {
  const c = document.createElement('canvas')
  c.width = 33; c.height = 9
  const blob = await new Promise((r) => c.toBlob(r))
  await window.__app.images.insertFiles([new File([blob], 'image.png', { type: 'image/png' })])
})
const save = (t) => t.page.evaluate(() => window.__app.save())
const widths = (t) => t.page.evaluate(async () => {
  const all = [...document.querySelectorAll('#write .md-image img')]
  await Promise.all(all.map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r }))))
  return all.map((i) => i.naturalWidth)
})
const open = async (t, name) => {
  await t.page.evaluate((p) => window.__app.openPath(p), join(t.work, name))
  await t.page.waitForFunction((n) => window.__app.name === n, name, { timeout: 5000 })
}
const set = async (t, patch) => { await t.page.evaluate((p) => window.cinnabar.setSettings(p), patch); await t.page.waitForTimeout(80) }

const pics = { 'pics/猫.svg': svg(11), 'pics/狗.svg': svg(12), 'pics/a (1).svg': svg(13), 'pics/鸟.svg': svg(14) }

await suite('images', {
  files: { ...pics, '笔记.md': '# 案头清单\n\n第一段\n\n*  保留  *原样*\n\n## 二、购物\n\n末段\n' },
  open: '笔记.md', settings: { imageDotSlash: true, imageFolder: './image_md' }
}, {
  'a picture that had a place elsewhere loses the chapter and number of that': async (t) => {
    const before = await t.text()
    mkdirSync(join(t.work, '别处'), { recursive: true })
    for (const [name, width] of [['二、购物-7-袋子', 31], ['随便-7-袋子', 32]]) writeFileSync(join(t.work, '别处', `${name}.svg`), svg(width))
    await t.caret('第一段', 3)
    await add(t, '别处/二、购物-7-袋子.svg', '别处/随便-7-袋子.svg')
    // The second has a name that somebody gave it, for all one knows.
    assert.match(await t.text(), /第一段!\[袋子\]\(\.\/image_md\/案头清单-1-袋子\.svg\)\s*!\[随便-7-袋子\]\(\.\/image_md\/案头清单-2-随便-7-袋子\.svg\)/)
    assert.deepEqual(await widths(t), [31, 32])
    await t.press('Control+z')
    assert.equal(await t.text(), before)
    rmSync(join(t.work, 'image_md'), { recursive: true })
  },
  'inserted images get chapter, number and name': async (t) => {
    await t.caret('第一段', 3)
    await add(t, 'pics/猫.svg')
    assert.match(await t.text(), /第一段!\[猫\]\(\.\/image_md\/案头清单-1-猫\.svg\)/)
    await t.caret('末段', 2)
    await add(t, 'pics/a (1).svg', 'pics/狗.svg')
    assert.match(await t.text(), /!\[a \(1\)\]\(\.\/image_md\/二、购物-1-a%20%281%29\.svg\) !\[狗\]\(\.\/image_md\/二、购物-2-狗\.svg\)/)
    await paste(t)
    assert.deepEqual(list(t), ['二、购物-1-a (1).svg', '二、购物-2-狗.svg', '二、购物-3.png', '案头清单-1-猫.svg'].sort())
    assert.deepEqual(await widths(t), [11, 13, 12, 33])
    await save(t)
    assert.match(disk(t, '笔记.md'), /^\*  保留  \*原样\*$/m)
  },
  'an image put before others moves their numbers on save': async (t) => {
    await t.caret('末段')
    await add(t, 'pics/鸟.svg')
    assert.ok(list(t).includes('二、购物-1-鸟.svg'))
    assert.ok(list(t).includes('二、购物-1-a (1).svg'), 'names stay until the save')
    await save(t)
    assert.deepEqual(list(t), ['二、购物-1-鸟.svg', '二、购物-2-a (1).svg', '二、购物-3-狗.svg', '二、购物-4.png', '案头清单-1-猫.svg'].sort())
    assert.match(disk(t, '笔记.md'), /二、购物-1-鸟\.svg\)末段!\[a \(1\)\]\(\.\/image_md\/二、购物-2-a%20%281%29\.svg\) !\[狗\]\(\.\/image_md\/二、购物-3-狗\.svg\)!\[image\]\(\.\/image_md\/二、购物-4\.png\)/)
    assert.deepEqual(await widths(t), [11, 14, 13, 12, 33])
    assert.equal(await t.page.evaluate(() => window.__app.dirty), false)
  },
  'undo after such a save keeps leading to the files': async (t) => {
    await t.press('Control+z')
    assert.doesNotMatch(await t.text(), /鸟/)
    assert.deepEqual(await widths(t), [11, 13, 12, 33])
    await save(t)
    assert.ok(list(t).includes('二、购物-1-a (1).svg'))
    await t.press('Control+y')
    assert.deepEqual(await widths(t), [11, 14, 13, 12, 33])
    await save(t)
    assert.deepEqual(await widths(t), [11, 14, 13, 12, 33])
    assert.match(disk(t, '笔记.md'), /二、购物-1-鸟/)
  },
  'a new chapter title renames its images': async (t) => {
    await t.caret('购物', 2)
    await t.type('车')
    await save(t)
    assert.deepEqual(list(t).filter((f) => f.startsWith('二、购物车-')).length, 4)
    assert.deepEqual(await widths(t), [11, 14, 13, 12, 33])
    assert.match(disk(t, '笔记.md'), /^\*  保留  \*原样\*$/m)
  },
  'images of the same name can trade places': async (t) => {
    for (const [i, w] of [[1, 21], [2, 22], [3, 23]]) writeFileSync(join(t.work, `image_md/互换-${i}.svg`), svg(w))
    writeFileSync(join(t.work, '互换.md'), '# 互换\n\n甲 ![](image_md/互换-1.svg)\n\n乙 ![](image_md/互换-2.svg)\n\n丙 ![](image_md/互换-3.svg)\n')
    await open(t, '互换.md')
    assert.deepEqual(await widths(t), [21, 22, 23])
    await t.caret('甲')
    await t.press('Alt+ArrowDown')
    assert.deepEqual(await widths(t), [22, 21, 23], 'the paragraph moved')
    await save(t)
    assert.equal(disk(t, '互换.md'), '# 互换\n\n乙 ![](image_md/互换-1.svg)\n\n甲 ![](image_md/互换-2.svg)\n\n丙 ![](image_md/互换-3.svg)\n')
    assert.deepEqual(await widths(t), [22, 21, 23])
    assert.match(readFileSync(join(t.work, 'image_md/互换-1.svg'), 'utf8'), /width="22"/)
    assert.equal(list(t).filter((f) => f.startsWith('~')).length, 0)
  },
  'names of the user and images of other documents stay': async (t) => {
    writeFileSync(join(t.work, 'image_md/我的图.svg'), svg(31))
    writeFileSync(join(t.work, 'image_md/共用-1.svg'), svg(32))
    writeFileSync(join(t.work, 'image_md/共用-2.svg'), svg(34))
    writeFileSync(join(t.work, '别处.md'), '![](image_md/%E5%85%B1%E7%94%A8-1.svg)\n')
    writeFileSync(join(t.work, '共用.md'), '# 共用\n\n![](image_md/我的图.svg)\n\n![](image_md/共用-1.svg)\n\n![](image_md/共用-2.svg)\n')
    await open(t, '共用.md')
    await t.caret('共用', 2)
    await t.type('的')
    await save(t)
    const text = disk(t, '共用.md')
    assert.match(text, /我的图\.svg/)
    assert.match(text, /image_md\/共用-1\.svg/)
    assert.match(text, /image_md\/共用的-2\.svg/)
    assert.deepEqual(await widths(t), [31, 32, 34])
  },
  'a save that fails gives the names back': async (t) => {
    await open(t, '互换.md')
    await t.caret('互换', 2)
    await t.type('了')
    const before = list(t)
    await t.answer(2)
    // Someone else changes the file; the save is refused and cancelled. Saves at once, before the app notices the change by itself.
    writeFileSync(join(t.work, '互换.md'), disk(t, '互换.md') + '\n外部\n')
    assert.equal(await save(t), false)
    assert.deepEqual(list(t), before)
    assert.match(await t.text(), /互换-1\.svg/)
    assert.deepEqual(await widths(t), [22, 21, 23])
  },
  'source mode inserts under the right chapter': async (t) => {
    writeFileSync(join(t.work, '源码.md'), '# 源码\n\n正文\n')
    await t.answer(1)
    await open(t, '源码.md')
    await t.cmd('sourceMode')
    await t.page.waitForFunction(() => window.__app.editor.source)
    await t.page.evaluate(() => { const s = window.__app.editor.source; s.dispatch({ selection: { anchor: s.state.doc.length } }) })
    await add(t, 'pics/猫.svg')
    await t.cmd('sourceMode')
    await t.page.waitForFunction(() => !window.__app.editor.source)
    assert.match(await t.text(), /image_md\/源码-1-猫\.svg/)
    assert.deepEqual(await widths(t), [11])
    await save(t)
  },
  'a save in source mode puts names in order as well': async (t) => {
    writeFileSync(join(t.work, '源码二.md'), '# 源码二\n\n正文\n')
    await open(t, '源码二.md')
    await t.caret('正文', 2)
    await add(t, 'pics/猫.svg', 'pics/狗.svg')
    await save(t)
    await t.cmd('sourceMode')
    await t.page.waitForFunction(() => window.__app.editor.source)
    await t.page.evaluate(() => { const s = window.__app.editor.source; const at = s.state.doc.toString().indexOf('正文'); s.dispatch({ selection: { anchor: at } }) })
    await add(t, 'pics/鸟.svg')
    await save(t)
    const names = [...disk(t, '源码二.md').matchAll(/源码二-[^)]*/g)].map(String)
    assert.deepEqual(names, ['源码二-1-鸟.svg', '源码二-2-猫.svg', '源码二-3-狗.svg'])
    assert.deepEqual(list(t).filter((x) => x.startsWith('源码二')), names)
    // The caret is where it was, behind the new picture.
    assert.match(await t.page.evaluate(() => { const { state } = window.__app.editor.source; return state.sliceDoc(state.selection.main.head) }), /^正文/)
    await t.cmd('sourceMode')
    await t.page.waitForFunction(() => !window.__app.editor.source)
    assert.deepEqual(await widths(t), [14, 11, 12])
  },
  'a picture that was taken out gets its file and number back': async (t) => {
    writeFileSync(join(t.work, '再来.md'), '# 再来\n\n正文\n')
    await open(t, '再来.md')
    const own = () => list(t).filter((x) => x.startsWith('再来'))
    await t.caret('正文', 2)
    await add(t, 'pics/猫.svg')
    await paste(t)
    await save(t)
    assert.deepEqual(own(), ['再来-1-猫.svg', '再来-2.png'])
    await t.press('Control+z', 'Control+z')
    assert.equal(await t.text(), '# 再来\n\n正文\n')
    await add(t, 'pics/猫.svg')
    await paste(t)
    assert.match(await t.text(), /再来-1-猫\.svg\)!\[image\]\([^)]*再来-2\.png/)
    assert.deepEqual(own(), ['再来-1-猫.svg', '再来-2.png'])
    // One that is still shown gets a second file, and so does another picture of the same name.
    await add(t, 'pics/猫.svg')
    mkdirSync(join(t.work, '别处'), { recursive: true })
    writeFileSync(join(t.work, '别处', '猫.svg'), svg(35))
    await t.press('Control+a', 'Delete')
    await add(t, '别处/猫.svg')
    assert.deepEqual(await widths(t), [35])
    await t.press('Control+z', 'Control+z')
    assert.deepEqual(await widths(t), [11, 33, 11])
    await save(t)
    assert.deepEqual(await widths(t), [11, 33, 11])
  },
  'a click chooses the whole picture, and its source only once the caret is in there': async (t) => {
    const look = () => t.page.evaluate(() => {
      const { anchorNode: x, anchorOffset: i } = getSelection()
      const caret = getComputedStyle(x.parentElement).caretColor !== 'rgba(0, 0, 0, 0)'
      const framed = [...document.querySelectorAll('#write .md-image')].map((m) => getComputedStyle(m).outlineStyle === 'solid')
      if (x.nodeType !== 3 || !i) return { caret, framed }
      const r = document.createRange()
      r.setStart(x, i - 1); r.setEnd(x, i)
      const [a, b] = [r.getBoundingClientRect(), x.parentElement.nextElementSibling?.getBoundingClientRect()]
      return { caret, framed, behind: r.toString(), above: a.height > 0 && a.bottom <= b?.top + 1 }
    })
    const first = () => t.page.locator('#write .md-image').first().click()
    for (const [source, last] of [['![猫](pics/猫.svg)', ')'], ['<img src="pics/猫.svg" width="50%" />', '>']]) {
      for (const [before, after] of [['', ''], ['前面 ', ' 后面'], ['', '<!-- 换一张 -->']]) {
        const md = (x) => `上\n\n${before}${x}${after}\n\n![狗](pics/狗.svg)\n\n下\n`
        const what = source + after
        await t.load(md(source))
        await first()
        assert.deepEqual((({ caret, framed }) => ({ caret, framed }))(await look()), { caret: false, framed: [true, false] }, what)
        // Up or left, or a click at the end of the source, and it is the source that is meant.
        for (const into of [() => t.press('ArrowLeft'), () => t.press('ArrowUp'), async () => {
          const at = await t.page.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.md-image-src')); const b = [...r.getClientRects()].at(-1); return [b.right - 1, b.top + b.height / 2] })
          await t.page.mouse.click(...at)
        }]) {
          await first()
          assert.equal((await look()).caret, false, what)
          await into()
          assert.deepEqual(await look(), { caret: true, framed: [false, false], behind: last, above: before === '' }, what)
        }
        await t.press('Backspace')
        assert.equal(await t.text(), md(source.slice(0, -1)), what)
        await t.press('Control+z')
        // Typing goes below it, and nothing stays behind of what is drawn, wherever the text goes.
        await first()
        await t.type('字')
        assert.equal(await t.text(), md(source + '字'), what)
        assert.deepEqual((await look()).framed, [false, false])
        await t.press('Backspace', 'Enter')
        assert.equal((await widths(t)).length, 2)
        await t.press('ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowDown')
        assert.equal((await widths(t)).length, 2)
        for (const key of ['Backspace', 'Delete']) {
          await t.load(md(source))
          await first()
          await t.press(key)
          assert.equal(await t.text(), md(''), key + what)
          assert.deepEqual(await widths(t), [12])
          // Brought back it is chosen again, and the same key takes it away again.
          await t.press('Control+z')
          assert.equal(await t.text(), md(source), what)
          assert.deepEqual(await look().then((x) => [x.caret, x.framed]), [false, [true, false]], what)
          await t.press(key)
          assert.deepEqual(await widths(t), [12])
          await t.type('新')
          assert.equal(await t.text(), md('新'), what)
        }
      }
    }
  },
  'a chosen picture is deleted with what is around nothing else, copied, cut and changed as one': async (t) => {
    const first = () => t.page.locator('#write .md-image').first().click()
    const gone = async (md, key = 'Delete') => { await t.load(md); await first(); await t.press(key); return t.text() }
    assert.equal(await gone('上\n\n[![猫](pics/猫.svg)](https://example.com)\n\n下\n'), '上\n\n\n\n下\n')
    assert.equal(await gone('上\n\n<div align="center">\n\n![猫](pics/猫.svg)\n\n</div>\n\n下\n'), '上\n\n\n\n下\n')
    assert.equal(await gone('上\n\n<div align="center">\n\n![猫](pics/猫.svg)\n\n字\n\n</div>\n'), '上\n\n<div align="center">字</div>\n')
    assert.equal(await gone('- 一\n- ![猫](pics/猫.svg)\n- 三\n'), '- 一\n- \n- 三\n')
    assert.match(await gone('| 甲 | 乙 |\n| --- | --- |\n| ![猫](pics/猫.svg) | 2 |\n'), /\|\s+\| 2\s+\|/)
    // Of two side by side only the one that was clicked.
    await t.load('![猫](pics/猫.svg)![狗](pics/狗.svg)\n')
    await first()
    assert.deepEqual(await t.page.evaluate(() => [...document.querySelectorAll('#write .md-image')].map((m) => getComputedStyle(m).outlineStyle)), ['solid', 'none'])
    await t.press('Backspace')
    assert.equal(await t.text(), '![狗](pics/狗.svg)\n')

    await t.load('上\n\n![猫](pics/猫.svg)\n\n下\n')
    await first()
    await t.press('Control+c')
    assert.equal(await t.text(), '上\n\n![猫](pics/猫.svg)\n\n下\n')
    await t.press('Control+x')
    assert.equal(await t.text(), '上\n\n\n\n下\n')
    await t.caret('下', 1)
    await t.press('Enter', 'Control+v')
    assert.equal(await t.text(), '上\n\n\n\n下\n\n![猫](pics/猫.svg)\n')
    // Just pasted it is chosen: the key that deletes takes back all of it.
    await t.press('Backspace')
    assert.deepEqual(await widths(t), [])

    // What the toolbox does to it leaves it chosen.
    await t.load('上\n\n![猫](pics/猫.svg)\n\n下\n')
    await first()
    await t.cmd('imageWidth', 40)
    assert.match(await t.text(), /width="40%"/)
    await t.press('Delete')
    assert.equal(await t.text(), '上\n\n\n\n下\n')

    // One without an address asks for it.
    await t.load('上\n\n![]()\n\n下\n')
    await first()
    await t.type('pics/狗.svg')
    assert.equal(await t.text(), '上\n\n![](pics/狗.svg)\n\n下\n')
    await t.answer(1)
    await open(t, '源码.md')
  },
  'chapter numbers and kept names': async (t) => {
    await set(t, { imageNaming: 'number' })
    await add(t, 'pics/狗.svg')
    assert.match(await t.text(), /image_md\/0-\d-狗\.svg/)
    await save(t)
    assert.match(disk(t, '源码.md'), /image_md\/0-1-/)
    await set(t, { imageNaming: 'original' })
    await add(t, 'pics/鸟.svg')
    assert.match(await t.text(), /image_md\/鸟\.svg/)
    await set(t, { imageNaming: 'chapter' })
    await save(t)
  },
  'a document moved in the file list takes its images along': async (t) => {
    mkdirSync(join(t.work, 'sub'))
    const [from, to] = [join(t.work, '笔记.md'), join(t.work, 'sub')]
    const r = await t.page.evaluate(([a, b]) => window.cinnabar.fileOp('move', a, b), [from, to])
    assert.ok(r.ok, r.message)
    assert.equal(list(t, 'sub/image_md').length, 5)
    assert.equal(list(t).filter((f) => f.startsWith('二、购物车-')).length, 0)
  },
  'so does one that was renamed by another program, where the folder is called after the document': async (t) => {
    await t.page.evaluate(() => window.cinnabar.setSettings({ imageInsertAction: 'copyToNamedAssets' }))
    mkdirSync(join(t.work, 'named/旧名.assets'), { recursive: true })
    mkdirSync(join(t.work, 'named/别的.assets'))
    mkdirSync(join(t.work, 'away'))
    for (const f of ['旧名.assets/image1.svg', '旧名.assets/没用到.svg', '别的.assets/image1.svg']) writeFileSync(join(t.work, 'named', f), readFileSync(join(t.work, 'pics/猫.svg')))
    writeFileSync(join(t.work, 'named/旧名.md'), '![](旧名.assets/image1.svg)\n')
    writeFileSync(join(t.work, 'named/别的.md'), '![](别的.assets/image1.svg)\n')
    const op = (...args) => t.page.evaluate((a) => window.cinnabar.fileOp(...a), args)
    renameSync(join(t.work, 'named/旧名.md'), join(t.work, 'named/新名.md'))
    const r = await op('move', join(t.work, 'named/新名.md'), join(t.work, 'away'))
    assert.ok(r.ok, r.message)
    assert.deepEqual(list(t, 'away/旧名.assets'), ['image1.svg'])
    // A copy stays, because another document beside it has a picture of that name.
    assert.deepEqual(list(t, 'named/旧名.assets'), ['image1.svg', '没用到.svg'])
    assert.deepEqual(list(t, 'away'), ['新名.md', '旧名.assets'].sort())
    assert.deepEqual(list(t, 'named/别的.assets'), ['image1.svg'])
    await t.page.evaluate(() => window.cinnabar.setSettings({ imageInsertAction: 'copyToFolder' }))
  }
})

// A document without a path yet, and one saved under another folder.
const t = await start({ files: pics })
try {
  await t.type('# 新篇\n正文')
  await add(t, 'pics/猫.svg')
  await paste(t)
  assert.deepEqual(await widths(t), [11, 33])
  mkdirSync(join(t.work, 'one'))
  mkdirSync(join(t.work, 'two'))
  await t.saveTo(join(t.work, 'one', '新.md'))
  assert.ok(await save(t))
  assert.deepEqual(list(t, 'one/asset/新/image'), ['新篇-1-猫.svg', '新篇-2.png'].sort())
  assert.match(disk(t, 'one/新.md'), /!\[猫\]\(asset\/新\/image\/新篇-1-猫\.svg\)!\[image\]\(asset\/新\/image\/新篇-2\.png\)/)
  assert.equal(await t.page.evaluate(() => window.__app.dirty), false)
  await t.saveTo(join(t.work, 'two', '副本.md'))
  await t.page.evaluate(() => window.__app.save({ as: true }))
  assert.deepEqual(list(t, 'two/asset/副本/image'), ['新篇-1-猫.svg', '新篇-2.png'].sort())
  assert.deepEqual(list(t, 'one/asset/新/image'), ['新篇-1-猫.svg', '新篇-2.png'].sort())
  assert.deepEqual(await widths(t), [11, 33])
  assert.deepEqual(t.errors, [])
  console.log('  ok    images › first save and save as bring the images')
} catch (e) { console.log('  FAIL  images › first save and save as bring the images\n        ' + e.message); process.exitCode = 1 } finally { await t.close() }

// Cleaning up: only what nothing around the document mentions goes, after a question, to the Recycle Bin.
const names = ['用到.svg', '别的文档 (1).svg', '网页.svg', '上级.svg', '子目录.svg', '草稿.svg', '刚删.svg', '多余1.svg', '多余2.png']
await suite('images-clean', {
  files: {
    ...Object.fromEntries(names.map((n) => [`书/image_md/${n}`, svg(9)])), '书/image_md/说明.txt': '不是图片',
    '书/正文.md': '![](image_md/用到.svg) ![](image_md/刚删.svg)', '书/别的.md': '![](image_md/%E5%88%AB%E7%9A%84%E6%96%87%E6%A1%A3%20%281%29.svg)', '书/导出.html': '<img src="image_md/网页.svg">',
    '总.md': '<img src="书/image_md/上级.svg">', '书/附录/甲.md': '![x][1]\n\n[1]: ../image_md/子目录.svg'
  },
  open: '书/正文.md', ignore: /404/
}, {
  'only images nobody mentions are offered, and moved only when agreed': async (t) => {
    // Unsaved text of another window.
    writeFileSync(join(t.profile, 'drafts/other.json'), JSON.stringify({ id: 'other', path: null, content: '![](image_md/草稿.svg)', time: 1 }))
    // The Recycle Bin of the computer is left alone.
    await t.app.evaluate(({ dialog, shell }) => {
      globalThis.__asked = []; globalThis.__binned = []; globalThis.__answer = 1
      dialog.showMessageBox = async (_w, o) => { globalThis.__asked.push(o.detail); return { response: globalThis.__answer } }
      shell.trashItem = async (p) => { globalThis.__binned.push(p.split('\\').pop()) }
    })
    const seen = () => t.app.evaluate(() => ({ asked: globalThis.__asked.splice(0), binned: globalThis.__binned.splice(0) }))
    await t.page.evaluate(() => window.__app.editor.replaceText('![](image_md/用到.svg)'))
    const clean = () => t.page.evaluate(() => window.__app.images.clean())
    await clean()
    let r = await seen()
    assert.deepEqual(r.asked[0].split('\n').slice(3), ['image_md/多余1.svg', 'image_md/多余2.png'])
    assert.deepEqual(r.binned, [])
    await t.app.evaluate(() => { globalThis.__answer = 0 })
    await clean()
    assert.deepEqual((await seen()).binned, ['多余1.svg', '多余2.png'])
    // Taken out of the text and saved, an image is no longer used.
    await save(t)
    await clean()
    assert.deepEqual((await seen()).binned, ['刚删.svg', '多余1.svg', '多余2.png'])
    // In a folder that is not the document's own, nobody can tell.
    await set(t, { imageFolder: join(t.dir, 'far') })
    await clean()
    assert.deepEqual(await seen(), { asked: [], binned: [] })
  }
})
