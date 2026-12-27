/** Files from and for other programs: encodings, Word and web pages, pictures of whole documents. */
import { execFileSync, spawnSync } from 'node:child_process'
import { crc32, deflateSync } from 'node:zlib'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import iconv from 'iconv-lite'
import { readZip, unpack } from '../../src/main/docx.ts'
import { assert, output, root, start, suite } from './harness.mjs'

const hasPandoc = !spawnSync('pandoc', ['--version'], { windowsHide: true }).error
const wait = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 8000 })
const open = async (t, name) => { await t.page.evaluate((p) => window.__app.openPath(p), join(t.work, name)); await wait(t, (n) => window.__app.name === n, name) }
const exportTo = async (t, format, name) => { await t.saveTo(join(t.work, name)); assert.ok(await t.page.evaluate((f) => window.__app.export(f), format), `${format} was not exported`); return join(t.work, name) }
const importFrom = async (t, name) => {
  await t.app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }) }, join(t.work, name))
  await t.answer(1)
  const before = await t.text()
  await t.cmd('import')
  await wait(t, (b) => window.__app.editor.getText() !== b, before)
  return t.text()
}
/** A picture of one colour. */
const png = (w, h) => {
  const chunk = (type, data) => { const b = Buffer.alloc(data.length + 12); b.writeUInt32BE(data.length); b.write(type, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, data.length + 8)), data.length + 8); return b }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 0, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.alloc((w + 1) * h, 120).map((x, i) => (i % (w + 1) ? x : 0)))), chunk('IEND', Buffer.alloc(0))])
}
const gbk = (s) => iconv.encode(s, 'gb18030')
const readme = '# My tool\n\nInstall it with npm and run it once.\n\n使用方法如下。\n'

await suite('exchange', {
  files: {
    'a.md': '开始', 'gbk.md': gbk(readme), 'gbk2.md': gbk('# 标题\n\n内容'), 'gbk3.md': gbk('你好'), 'latin.md': Buffer.from('été à la plage, déjà vu\n', 'latin1'),
    'broken.md': Buffer.concat([Buffer.from('# 中文文档\n\n这里坏了一个字节', 'utf8'), Buffer.from([0xff]), Buffer.from('，其余都好。\n', 'utf8')]),
    'pic 1.png': readFileSync(join(root, 'build/icon.png')), 'data.csv': gbk('姓名,城市\n张三,北京\n')
  }, open: 'a.md'
}, {
  'Chinese files in the old encoding open and save as they are': async (t) => {
    for (const [name, text] of [['gbk2.md', '# 标题\n\n内容'], ['gbk3.md', '你好'], ['latin.md', 'été à la plage, déjà vu\n'], ['gbk.md', readme]]) { await open(t, name); assert.equal(await t.text(), text, name) }
    await t.press('Control+End')
    await t.type('新增一句')
    await t.press('Control+s')
    await wait(t, () => !window.__app.dirty)
    assert.equal(iconv.decode(readFileSync(join(t.work, 'gbk.md')), 'gb18030').trimEnd(), readme.trimEnd() + '新增一句')
    await open(t, 'broken.md')
    // Shown as \uFFFD, but still known.
    assert.match(await t.text(), /^# 中文文档\n\n这里坏了一个字节\uDCFF，其余都好。/)
    const list = await t.page.evaluate((p) => window.cinnabar.listFiles(p), t.work)
    assert.match(list.find((f) => f.name === 'gbk2.md').excerpt, /标题 内容/)
  },
  'other kinds of files are refused, hidden ones saved': async (t) => {
    writeFileSync(join(t.work, 'x.bin'), Buffer.from([1, 0, 2, 0, 0, 9]))
    await t.app.evaluate(({ dialog }) => { globalThis.__box = null; dialog.showErrorBox = (_t, text) => { globalThis.__box = text } })
    await t.page.evaluate((p) => window.cinnabar.openPath(p), join(t.work, 'x.bin'))
    for (let i = 0; i < 40 && !await t.app.evaluate(() => globalThis.__box); i++) await t.page.waitForTimeout(50)
    assert.match(await t.app.evaluate(() => globalThis.__box), /不是文本文件/)
    writeFileSync(join(t.work, 'hidden.md'), 'a long first version')
    execFileSync('attrib', ['+h', join(t.work, 'hidden.md')])
    await open(t, 'hidden.md')
    await t.load('短')
    await t.page.evaluate(() => { window.__app.editor.markUnsaved(); return window.__app.save() })
    assert.equal(readFileSync(join(t.work, 'hidden.md'), 'utf8').trimEnd(), '短')
  },
  'folders with open files can be renamed and deleted': async (t) => {
    mkdirSync(join(t.work, 'del/deep'), { recursive: true })
    writeFileSync(join(t.work, 'del/deep/x.md'), 'x')
    const [win] = await Promise.all([t.app.waitForEvent('window'), t.page.evaluate((p) => window.cinnabar.openPath(p, true), join(t.work, 'del/deep/x.md'))])
    await win.waitForFunction(() => window.__app?.name === 'x.md')
    await win.evaluate(() => window.__app.run('fileList'))
    await win.waitForTimeout(100)
    const op = (...a) => t.page.evaluate((x) => window.cinnabar.fileOp(...x), a)
    assert.deepEqual(await op('rename', join(t.work, 'del'), 'moved'), { ok: true, path: join(t.work, 'moved') })
    await win.waitForFunction((p) => window.__app.file.path === p && window.__app.sidebar.folder === p.slice(0, -5), join(t.work, 'moved/deep/x.md'), { timeout: 5000 })
    // The real Recycle Bin is left alone.
    await t.app.evaluate(({ shell }) => { shell.trashItem = async (p) => { process.getBuiltinModule('fs').rmSync(p, { recursive: true }) } })
    assert.equal((await op('trash', join(t.work, 'moved'))).ok, true)
    assert.equal(existsSync(join(t.work, 'moved')), false)
    await win.waitForFunction((p) => window.__app.dirty && window.__app.sidebar.folder === p, t.work, { timeout: 5000 })
    assert.equal(await win.evaluate(() => window.__app.editor.getText()), 'x')
    await t.answer(1)
    await win.evaluate(() => window.__app.run('close'))
  },
  'linked folders are listed without going round in circles': async (t) => {
    mkdirSync(join(t.dir, 'far'))
    writeFileSync(join(t.dir, 'far/linked.md'), 'far away')
    symlinkSync(join(t.dir, 'far'), join(t.work, 'link'), 'junction')
    mkdirSync(join(t.work, 'loop'))
    symlinkSync(t.work, join(t.work, 'loop/back'), 'junction')
    const [tree, list] = await t.page.evaluate(async (p) => [await window.cinnabar.readFolder(p), await window.cinnabar.listFiles(p)], t.work)
    assert.ok(tree.find((e) => e.name === 'link').isDir)
    assert.equal(list.filter((f) => f.name === 'linked.md').length, 1)
    assert.equal(list.filter((f) => f.name === 'a.md').length, 1)
  },
  'a file named twice opens once': async (t) => {
    writeFileSync(join(t.work, 'twice.log'), 'twice')
    const path = join(t.work, 'twice.log')
    await t.app.evaluate(({ app }, p) => { app.emit('second-instance', {}, ['cinnabar.exe', p, p], '') }, path)
    await t.page.waitForTimeout(900)
    const names = await Promise.all(t.app.windows().map((w) => w.evaluate(() => window.__app?.name)))
    assert.equal(names.filter((x) => x === 'twice.log').length, 1)
    for (const w of t.app.windows()) if (await w.evaluate(() => window.__app?.name) === 'twice.log') await w.evaluate(() => window.__app.run('close')).catch(() => {})
  },
  'lists, notes and links come out as they are on the page': async (t) => {
    const lists = '- 甲\n- 乙\n  - 丙\n\n---\n\n- 甲\n\n- 乙\n\n  - 丙\n\n---\n\n- [x] 甲\n- [ ] 乙\n\n---\n\n- [x] 甲\n\n- [ ] 乙\n\n---\n\n- [ ] 甲\n\n  乙\n\n---\n\n1. 甲\n\n   乙\n2. 丙\n'
    await t.load(`${lists}\n后\n`)
    // Where every line of text stands, counted from the first one.
    const measure = `(() => { const out = []; const w = document.createTreeWalker(document.getElementById('write'), NodeFilter.SHOW_TEXT); for (let x; (x = w.nextNode());) if (/^\\s*[甲乙丙后]\\s*$/.test(x.data)) { const r = document.createRange(); r.selectNodeContents(x); out.push(Math.round(r.getBoundingClientRect().top)) } return out.map((y) => y - out[0]) })()`
    const here = await t.page.evaluate(measure)
    writeFileSync(join(t.work, 'lists.html'), await t.page.evaluate(() => window.__app.exportHtml('html')))
    const there = await t.app.evaluate(async ({ BrowserWindow }, [f, m]) => { const w = new BrowserWindow({ width: 1100, height: 800, show: false }); await w.loadFile(f); const r = await w.webContents.executeJavaScript(m); w.destroy(); return r }, [join(t.work, 'lists.html'), measure])
    assert.equal(here.length, 16)
    here.forEach((y, i) => assert.ok(Math.abs(y - there[i]) <= 1, `line ${i}: ${here} on the page, ${there} exported`))

    const html = async (md) => { await t.load(md); return t.page.evaluate(async () => new DOMParser().parseFromString(await window.__app.exportHtml('html-plain'), 'text/html').body.innerHTML.replace(/\s+/g, ' ')) }
    assert.match(await html('- [x] 甲\n\n- 乙\n'), /<li class="task-list-item"><p><input [^>]*> 甲<\/p> <\/li> <li><p>乙<\/p>/)
    const notes = await html('好![^1] 再看[^1]，用 `[^0-9]` 或 [^0-9] 匹配\n\n[^1]: 第一段\n\n    第二段\n')
    assert.match(notes, /好!<sup class="md-footnote"><a href="#fn-1" id="fnref-1" title="第一段 第二段">1<\/a><\/sup> 再看<sup class="md-footnote"><a href="#fn-1" title="第一段 第二段">1<\/a><\/sup>，用 <code>\[\^0-9\]<\/code> 或 \[\^0-9\] 匹配/)
    assert.match(notes, /<p>第一段<\/p> <p>第二段<\/p>/)
    assert.match(await html('看[甲]和[乙]\n\n> [甲]: a.md\n>   "标题"\n\n[乙]:\nb\\*.md\n'), /看<a href="a.md" title="标题">甲<\/a>和<a href="b\*.md">乙<\/a>/)
    assert.deepEqual(await t.page.evaluate(() => [...document.querySelectorAll('#write > p .md-link')].map((x) => x.dataset.href)), ['a.md', 'b*.md'])
    // A note that comes later makes one of what was text until then.
    await t.load('甲[^a]\n\n乙\n')
    const shown = () => t.page.evaluate(() => document.querySelectorAll('#write .md-footnote').length)
    assert.equal(await shown(), 0)
    await t.caret('乙', 1)
    await t.press('Enter')
    await t.type('[^a]: 注')
    await t.press('Enter')
    assert.equal(await shown(), 1)
    await t.press('Control+z')
    assert.equal(await shown(), 0)
  },
  'HTML around ordinary blocks stays around them': async (t) => {
    await open(t, 'a.md')
    await t.load('<details>\n<summary>更多</summary>\n\n里面 $x^2$\n\n```js\nlet a = 1\n```\n\n</details>\n\n外面[^1] ![两\n行](pic%201.png)\n\n# 甲\n\n[^1]: 注\n\n    # 注里的标题\n\n# title\n')
    const html = readFileSync(await exportTo(t, 'html', 'out.html'), 'utf8')
    const got = await t.page.evaluate((h) => {
      const d = new DOMParser().parseFromString(h, 'text/html')
      return { inside: d.querySelector('details').textContent.includes('里面'), math: !!d.querySelector('details .katex math'), code: !!d.querySelector('details pre'), outside: d.querySelector('details').textContent.includes('外面'), ids: [...d.querySelectorAll('h1')].map((x) => x.id + '=' + x.textContent), alt: d.querySelector('img').alt }
    }, html)
    assert.deepEqual(got, { inside: true, math: true, code: true, outside: false, ids: ['甲=甲', 'title=title', '注里的标题=注里的标题'], alt: '两 行' })
  },
  'a page saved elsewhere still finds its pictures': async (t) => {
    mkdirSync(join(t.work, '别处'))
    const html = readFileSync(await exportTo(t, 'html', '别处/out.html'), 'utf8')
    assert.match(html, /<img src="\.\.\/pic%201\.png"/)
  },
  'a page is as wide as the text in the window': async (t) => {
    const shares = {}
    for (const width of [0, 50, 90]) {
      await t.cmd('textWidth', width)
      await wait(t, (w) => window.__app.settings.textWidth === w, width)
      const file = await exportTo(t, 'html', `w${width}.html`)
      const seen = await t.app.evaluate(async ({ BrowserWindow }, path) => {
        const w = new BrowserWindow({ show: false, width: 1600, height: 800, useContentSize: true })
        await w.loadFile(path)
        const is = () => w.webContents.executeJavaScript('[document.querySelector("#write").offsetWidth, document.documentElement.clientWidth]')
        const wide = await is()
        w.setContentSize(600, 800)
        await new Promise((r) => setTimeout(r, 200))
        const narrow = await is()
        w.destroy()
        return { wide, narrow }
      }, file)
      shares[width] = seen.wide[0] / seen.wide[1]
      assert.ok(seen.narrow[0] >= Math.min(480, seen.narrow[1]) - 1 && seen.narrow[0] <= seen.narrow[1], `narrow window at ${width}: ${seen.narrow}`)
    }
    assert.ok(Math.abs(shares[50] - 0.5) < 0.01 && Math.abs(shares[90] - 0.9) < 0.01, JSON.stringify(shares))
    // 0 leaves it to the theme, and so does everything that is not a page.
    assert.ok(Math.abs(shares[0] - 0.5) > 0.02, JSON.stringify(shares))
    await t.cmd('textWidth', 50)
    for (const format of ['html-plain', 'pdf', 'image']) {
      const page = await t.page.evaluate((f) => window.__app.exportHtml(f), format)
      assert.ok(page.includes('</html>') && !page.includes('max(50%'), format)
    }
    assert.ok((await t.page.evaluate(() => window.__app.exportHtml('html'))).includes('max(50%'))
    await t.cmd('textWidth', 0)
  },
  'theme files come along': async (t) => {
    mkdirSync(join(t.profile, 'themes/mine'))
    copyFileSync(join(t.work, 'pic 1.png'), join(t.profile, 'themes/mine/bg.png'))
    writeFileSync(join(t.profile, 'themes/mine/extra.css'), '#write { outline: 1px solid red; background-image: url(bg.png); }')
    writeFileSync(join(t.profile, 'themes/mine.css'), '@import "mine/extra.css";\nbody { background: #101010; color: #eee; }')
    await t.cmd('theme', 'mine')
    await wait(t, () => document.getElementById('theme').dataset.id === 'mine' && document.documentElement.classList.contains('dark-paper'))
    assert.equal(await t.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--code-bg-color').trim()), '#232527')
    const html = readFileSync(await exportTo(t, 'html', 'themed.html'), 'utf8')
    assert.match(html, /outline: 1px solid red; background-image: url\("data:image\/png;base64,/)
    assert.match(html, /<html[^>]* class="dark-paper"/)
    await t.cmd('theme', 'sujian')
    await wait(t, () => document.getElementById('theme').dataset.id === 'sujian')
  },
  'a very long document becomes one readable picture': async (t) => {
    await t.load(Array.from({ length: 400 }, (_, i) => `## 第 ${i} 节\n\n一小段`).join('\n\n'))
    const png = readFileSync(await exportTo(t, 'image', 'long.png'))
    const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)]
    assert.ok(width === 900 && height > 30_000, `${width} x ${height}`)
    const seen = await t.page.evaluate(async (p) => { const i = new Image(); i.src = p; await i.decode(); return [i.naturalWidth, i.naturalHeight] }, 'cinnabar://file/' + encodeURIComponent(join(t.work, 'long.png')))
    assert.deepEqual(seen, [width, height])
  },
  'PDF keeps wide formulas and long tables on the page': async (t) => {
    await t.load(`# 甲\n\n一句\n\n| a | b |\n|---|---|\n${'| 1 | 2 |\n'.repeat(90)}\n$$\n${Array.from({ length: 40 }, (_, i) => `x_{${i}}`).join('+')}\n$$\n`)
    const pdf = readFileSync(await exportTo(t, 'pdf', 'wide.pdf'))
    copyFileSync(join(t.work, 'wide.pdf'), join(output, 'wide.pdf'))
    assert.ok(pdf.length > 10_000)
  },
  'on paper and in pictures nothing is folded up or cut off': async (t) => {
    const wide = Array.from({ length: 60 }, (_, i) => `x_{${i}}`).join('+') + '+\\color{red}{\\blacksquare}'
    await t.load(`<details>\n<summary>答案</summary>\n<div style="background:#00f;height:40px">42</div>\n</details>\n\n段落 $$${wide}$$ 后文\n\n$$\n${wide}\n$$\n`)
    // Right before printing, the page is asked what can be seen of it.
    await t.app.evaluate(({ app }) => {
      globalThis.__pages = []
      app.on('browser-window-created', globalThis.__look = (_e, w) => {
        const print = w.webContents.printToPDF.bind(w.webContents)
        w.webContents.printToPDF = async (o) => {
          globalThis.__pages.push(await w.webContents.executeJavaScript(`(() => {
            document.body.style.width = '${Math.floor((o.pageSize === 'A4' ? 210 : 210) / 25.4 * 96 * 0.8)}px'
            const right = (x) => Math.round(x.getBoundingClientRect().right)
            const out = { answer: document.querySelector('details div').checkVisibility({ contentVisibilityAuto: true }), beyond: [...document.querySelectorAll('.katex-display > .katex')].map((x) => right(x) - right(x.closest('p, .md-math-block'))) }
            document.body.style.width = ''
            return out
          })()`))
          return print(o)
        }
      })
    })
    await exportTo(t, 'pdf', 'whole.pdf')
    const [seen] = await t.app.evaluate(({ app }) => { app.off('browser-window-created', globalThis.__look); return globalThis.__pages })
    assert.ok(seen.answer && seen.beyond.length === 2 && seen.beyond.every((x) => x <= 40), JSON.stringify(seen))
    await exportTo(t, 'image', 'whole.png')
    const colours = await t.page.evaluate(async (p) => {
      const i = new Image()
      i.src = p
      await i.decode()
      const c = Object.assign(document.createElement('canvas'), { width: i.naturalWidth, height: i.naturalHeight }).getContext('2d')
      c.drawImage(i, 0, 0)
      const { data } = c.getImageData(0, 0, i.naturalWidth, i.naturalHeight)
      const reds = new Set()
      let blue = 0
      for (let k = 0; k < data.length; k += 4) {
        if (data[k + 2] > 200 && data[k] < 60 && data[k + 1] < 60) blue++
        if (data[k] > 200 && data[k + 1] < 90 && data[k + 2] < 90) reds.add(Math.floor(k / 4 / i.naturalWidth / 20))
      }
      return { blue, reds: reds.size }
    }, 'data:image/png;base64,' + readFileSync(join(t.work, 'whole.png')).toString('base64'))
    assert.ok(colours.blue > 5000 && colours.reds >= 2, JSON.stringify(colours))
  },
  'long code is printed in parts, and nothing of it is lost': async (t) => {
    // Empty lines where a part may end, and a comment that goes on over several of them.
    const line = (i) => (i % 40 > 37 ? '' : `reg[${i}] = (value >> ${i % 8}) & 0x3f;  // ${i}`)
    const code = [...Array.from({ length: 600 }, (_, i) => line(i)), '/* ' + 'Kommentar\n\n'.repeat(70) + '*/', ...Array.from({ length: 1400 }, (_, i) => line(i)), '', 'end'].join('\n')
    await t.load('# 甲\n\n```c\n' + code + '\n```\n\n```js\nconst a = 1\n```\n')
    await t.app.evaluate(({ app }) => {
      app.once('browser-window-created', (_e, w) => {
        const print = w.webContents.printToPDF.bind(w.webContents)
        w.webContents.printToPDF = async (o) => {
          globalThis.__code = await w.webContents.executeJavaScript(`(() => {
            const [long, short] = document.querySelectorAll('.md-fences > code')
            const height = long.parentElement.offsetHeight
            const seen = { text: long.textContent, words: [...long.children].map((x) => x.tagName === 'DIV' ? x.querySelectorAll('span').length : Infinity), short: short.innerHTML, height }
            const whole = long.cloneNode()
            for (const part of long.children) for (const x of part.childNodes) whole.append(x.cloneNode(true))
            long.replaceWith(whole)
            seen.before = whole.parentElement.offsetHeight
            whole.replaceWith(long)
            return seen
          })()`)
          return print(o)
        }
      })
    })
    await exportTo(t, 'pdf', 'code.pdf')
    const seen = await t.app.evaluate(() => globalThis.__code)
    assert.equal(seen.text, code)
    assert.ok(seen.words.length > 50 && Math.max(...seen.words) < 500, `${seen.words.length} parts of ${Math.max(...seen.words)} words`)
    assert.equal(seen.height, seen.before)
    assert.doesNotMatch(seen.short, /<div/)
  },
  'long lines in preformatted HTML are not cut off on paper': async (t) => {
    const line = Array.from({ length: 60 }, (_, i) => 'Wort' + i).join(' ')
    await t.load(`<pre>
${line}
</pre>

<div style="overflow:auto"><table><tr>${Array.from({ length: 30 }, (_, i) => `<td style="white-space:nowrap">Spalte ${i}</td>`).join('')}</tr></table></div>
`)
    const file = await exportTo(t, 'image', 'pre.png')
    assert.ok(readFileSync(file).readUInt32BE(16) <= 2 * 900 + 40, 'the picture is ' + readFileSync(file).readUInt32BE(16) + ' wide')
  },
  'printing shows the pages first, and the dialog of Windows only when asked': async (t) => {
    await t.app.evaluate(({ app }) => { globalThis.__printed = []; app.on('web-contents-created', (_e, c) => { c.print = (o, done) => { c.executeJavaScript(`[document.body.innerText.trim().slice(0, 2), [...document.styleSheets].some((s) => [...s.cssRules].some((r) => r instanceof CSSPageRule && r.style.margin))]`).then((x) => { globalThis.__printed.push([o.pageSize, ...x]); done(true) }) } }) })
    await t.load('甲乙\n')
    await t.cmd('print')
    let page
    for (let i = 0; i < 100 && !page; i++) { page = t.app.windows().find((w) => w.url().startsWith('file:')); await t.page.waitForTimeout(50) }
    await page.waitForSelector('iframe')
    assert.match(await page.title(), /^打印预览/)
    const src = decodeURIComponent(new URL(await page.getAttribute('iframe', 'src')).pathname.slice(1))
    assert.equal(readFileSync(src, 'latin1').slice(0, 5), '%PDF-')
    assert.deepEqual(await t.app.evaluate(() => globalThis.__printed), [])
    const copy = join(t.work, 'printed.pdf')
    await t.saveTo(copy)
    await page.click('#save')
    for (let i = 0; i < 100 && !existsSync(copy); i++) await t.page.waitForTimeout(25)
    assert.ok(existsSync(copy))
    await page.click('#print')
    for (let i = 0; i < 200 && !(await t.app.evaluate(() => globalThis.__printed.length)); i++) await t.page.waitForTimeout(25)
    assert.deepEqual(await t.app.evaluate(() => globalThis.__printed), [['A4', '甲乙', true]])
    await page.close()
    for (let i = 0; i < 100 && existsSync(src); i++) await t.page.waitForTimeout(25)
    assert.ok(!existsSync(src) && !existsSync(src.replace(/pdf$/, 'html')))
  },
  'the way back from a note shows where one has come': async (t) => {
    await t.load('甲[^1]\n\n[^1]: 乙\n')
    writeFileSync(join(t.work, 'back.html'), await t.page.evaluate(() => window.__app.exportHtml('html')))
    const lit = await t.app.evaluate(async ({ BrowserWindow }, f) => {
      const w = new BrowserWindow({ show: false })
      await w.loadFile(f)
      const at = (hash) => w.webContents.executeJavaScript(`location.hash = '${hash}'; new Promise((r) => setTimeout(() => r(['sup.md-footnote', '.footnotes li'].map((x) => getComputedStyle(document.querySelector(x)).boxShadow !== 'none').join()), 60))`)
      const out = [await at('#x'), await at('#fnref-1'), await at('#fn-1')]
      w.destroy()
      return out
    }, join(t.work, 'back.html'))
    assert.deepEqual(lit, ['false,false', 'true,false', 'false,true'])
  },
  'every address of a picture is found for an export': async (t) => {
    await t.load('文字 <picture><source srcset="pic%201.png 2x"><img src="pic 1.png"></picture> 后\n\n<video poster="pic 1.png" src="v.mp4"></video>\n\n<p>\n<img srcset="pic%201.png 1x, pic%201.png 2x" src="none.png">\n</p>\n')
    // In the page as well.
    await wait(t, () => [...document.querySelectorAll('#write img')].filter((i) => i.naturalWidth > 0).length === 2)
    const pdf = await t.page.evaluate(() => window.__app.exportHtml('pdf'))
    assert.equal(pdf.match(/(?:src|srcset|poster)="[^"]*"/g).filter((x) => !/="cinnabar:/.test(x)).join(), '')
    assert.match(pdf, /srcset="cinnabar:\S+ 1x, cinnabar:\S+ 2x"/)
    const html = await t.page.evaluate(() => window.__app.exportHtml('html-plain'))
    assert.match(html, /srcset="pic%201\.png 2x"/)
  },
  ...(hasPandoc ? {
    'Word gets everything the editor shows': async (t) => {
      await t.load('---\ntitle: 第一章: 开始\nauthor: "@某人"\n---\n\n[TOC]\n\n# 甲\n\n第一行\n第二行 <u>下划线</u> ==高亮== $x^2$ 注[^1]\n\n<img src="pic 1.png" alt="小图" style="zoom:50%" />\n\n| a |\n|---|\n| 甲<br>乙 |\n\n- [x] 完成\n\n```js\nlet a = 1\n```\n\n![远](//127.0.0.1/C$/no.png)\n\n[^1]: 脚注内容\n')
      const docx = await exportTo(t, 'docx', 'out.docx')
      const back = execFileSync('pandoc', ['-s', '-f', 'docx', '-t', 'markdown', '--wrap=none', docx], { encoding: 'utf8' })
      const xml = execFileSync('pandoc', ['-f', 'docx', '-t', 'native', docx], { encoding: 'utf8' })
      assert.match(back, /第一章: 开始/)
      assert.match(back, /第一行\\\s*\n第二行/)
      assert.match(xml, /Underline/)
      assert.match(back, /\{?\.mark|高亮/)
      assert.match(back, /\$x\^\{?2\}?\$/)
      assert.match(back, /\[\^1\]: .*脚注内容/)
      assert.equal(xml.match(/Image/g).length, 1)
      assert.match(xml, /"width"\s*,\s*"[\d.]+in"/)
      assert.match(back, /甲(\\|<br ?\/?>|\s)+乙/)
      assert.match(await t.text(), /第一章: 开始/)
      assert.match(readFileSync(await exportTo(t, 'latex', 'out.tex'), 'utf8'), /\\includegraphics[^\n]*pic 1\.png/)
    },
    'a title in the front matter and in the first heading is there once': async (t) => {
      const heads = async (md) => { await t.load(md); return execFileSync('pandoc', ['-s', '-f', 'docx', '-t', 'markdown', await exportTo(t, 'docx', 'titled.docx')], { encoding: 'utf8' }).split(/\r?\n/).filter((l) => /^(#|title:)/.test(l)).map((l) => l.replace(/ \{.*/, '')) }
      assert.deepEqual(await heads('---\ntitle: "论纸"\n---\n\n[toc]\n\n# 论**纸**\n\n文\n\n## 二\n'), ['title: 论纸', '# 目录', '## 二'])
      assert.deepEqual(await heads('---\ntitle: 论纸\n---\n\n# 第一章\n'), ['title: 论纸', '# 第一章'])
      assert.deepEqual(await heads('# 论纸\n\n## 二\n'), ['# 论纸', '## 二'])
    },
    'numbers of formulas and notes in notes arrive, and it is said what did not': async (t) => {
      await t.load('见 \\eqref{eq:a}、\\eqref{eq:b}。注[^1]。\n\n$$\nE = mc^2 \\tag{3-1} \\label{eq:a}\n$$\n\n$$\n\\begin{align}\na &= b \\notag \\\\\nc &= d \\label{eq:b}\n\\end{align}\n$$\n\n[^1]: 式 \\eqref{eq:a}，另有[^2]。\n\n[^2]: 里面的。\n')
      const native = execFileSync('pandoc', ['-f', 'docx', '-t', 'native', await exportTo(t, 'docx', 'num.docx')], { encoding: 'utf8' })
      assert.match(native, /3-1/)
      assert.match(native, /aligned[^]*\(1\)/)
      assert.ok(!/notag|\$\$/.test(native), native)
      assert.match(native, /里面的|\\37324/)
      assert.ok(!/LaTeX/.test(await t.page.textContent('.md-toast')))
      const tex = readFileSync(await exportTo(t, 'latex', 'num.tex'), 'utf8')
      assert.match(tex, /\\footnote\{式\s+\\eqref\{eq:a\}，另有（里面的。）。\}/)
      assert.match(tex, /\\tag\{3-1\}/)
      await t.load('水 $\\ce{H2O}$ 和 ![缺](nicht.png)\n')
      await exportTo(t, 'docx', 'left.docx')
      assert.match(await t.page.textContent('.md-toast'), /1 个公式转换不了.*\\ce\{H2O\}.*；有 1 张图片没有找到/)
    },
    'Word gets pictures in the size the editor shows': async (t) => {
      const sizes = { '<img src="pic 1.png" width="300" style="zoom:50%" />': 150, '<img src="pic 1.png" style="width:120px" />': 120, '<img src="pic 1.png" width="80%" />': 448, '<img src="pic 1.png" style="width:25%" />': 140 }
      await t.load(Object.keys(sizes).join('\n\n') + '\n')
      const xml = execFileSync('pandoc', ['-f', 'docx', '-t', 'native', await exportTo(t, 'docx', 'sizes.docx')], { encoding: 'utf8' })
      const widths = [...xml.matchAll(/"width"\s*,\s*"([\d.]+)in"/g)].map((m) => Math.round(Number(m[1]) * 96))
      assert.deepEqual(widths, Object.values(sizes))
    },
    'Word gets the looks of a template, and diagrams as pictures': async (t) => {
      const { writeZip } = await import('../../src/main/docx.ts')
      const inside = (file) => Object.fromEntries(readZip(readFileSync(file)).map((e) => [e.name.toString(), unpack(e)]))
      // As an office would hand it out: the text indented, lines of a fixed height, and none of Pandoc's own styles.
      const template = join(t.work, '模板 1.docx')
      execFileSync('pandoc', ['-o', template, '--print-default-data-file', 'reference.docx'])
      const files = readZip(readFileSync(template))
      const change = (name, fn) => { const e = files.find((x) => x.name.toString() === name); const data = Buffer.from(fn(unpack(e).toString('utf8'))); Object.assign(e, { method: 0, size: data.length, crc: crc32(data), packed: data }) }
      change('word/styles.xml', (x) => x.replace(/<w:style [^>]*w:styleId="(?:BodyText|FirstParagraph|Compact|Table|Figure|CaptionedFigure|ImageCaption|VerbatimChar)"[^]*?<\/w:style>/g, '')
        .replace(/(<w:name w:val="Normal"\s*\/>)/, '$1<w:pPr><w:spacing w:line="520" w:lineRule="exact"/><w:ind w:firstLineChars="200"/></w:pPr>'))
      change('word/document.xml', (x) => x.replace(/<w:sectPr\s*\/>|<w:sectPr[^]*?<\/w:sectPr>/, '<w:sectPr><w:pgSz w:w="8000" w:h="11000"/><w:pgMar w:top="1000" w:right="1111" w:bottom="1000" w:left="1222" w:header="500" w:footer="500" w:gutter="0"/></w:sectPr>'))
      writeFileSync(template, writeZip(files))
      const md = '甲 `x` 与 $\\frac{a}{b}$\n\n- 一\n- 二\n\n| a |\n|---|\n| 1 |\n\n```mermaid\ngraph LR\n  A[采样] --> B[滤波]\n```\n\n```c\nint x;\n```\n'
      await t.load(md)
      await t.app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }) }, template)
      await t.cmd('wordTemplate')
      await wait(t, () => window.__app.settings.wordTemplate.endsWith('模板 1.docx'))
      // The preferences show it, with a button for another one.
      const [prefs] = await Promise.all([t.app.waitForEvent('window'), t.cmd('preferences')])
      await prefs.locator('#prefs-nav button', { hasText: '导出' }).click()
      assert.equal(await prefs.locator('.row-file #pref-wordTemplate').inputValue(), template)
      await prefs.screenshot({ path: join(output, 'prefs-export.png') })
      await t.app.evaluate(() => { globalThis.__asked = 0 })
      await t.app.evaluate(({ dialog }) => { const before = dialog.showOpenDialog; dialog.showOpenDialog = async (...a) => { globalThis.__asked++; return before(...a) } })
      await prefs.locator('#choose-wordTemplate').click()
      for (let i = 0; i < 60 && !(await t.app.evaluate(() => globalThis.__asked)); i++) await t.page.waitForTimeout(25)
      assert.equal(await t.app.evaluate(() => globalThis.__asked), 1)
      await prefs.close()
      const made = inside(await exportTo(t, 'docx', 'styled.docx'))
      const [doc, styles] = ['word/document.xml', 'word/styles.xml'].map((x) => made[x].toString('utf8'))
      assert.match(doc, /<w:pgMar[^>]*w:left="1222"/)
      for (const id of ['Compact', 'Table', 'VerbatimChar', 'Figure']) assert.match(styles, new RegExp(`w:styleId="${id}"`), id)
      assert.match(doc, /<\/w:numPr><w:ind w:firstLineChars="0"\/>/)
      // The diagram, narrower than the page of the template, and in lines that make room for it.
      assert.equal(doc.match(/<w:drawing/g).length, 1)
      assert.ok(Number(/<wp:extent cx="(\d+)"/.exec(doc)[1]) <= (8000 - 1111 - 1222) * 635)
      assert.match(doc.slice(0, doc.indexOf('<w:drawing')).split('<w:p>').at(-1), /w:lineRule="atLeast"/)
      assert.equal(doc.replace(/<[^>]*>/g, '').includes('graph LR'), false)
      assert.equal(Object.keys(made).filter((x) => x.startsWith('word/media/')).length, 1)
      // The colours are those of the page: its boxes have the ground of code, and not the violet of Mermaid.
      const picture = 'data:image/png;base64,' + made[Object.keys(made).find((x) => x.startsWith('word/media/'))].toString('base64')
      const colours = await t.page.evaluate(async (src) => {
        const i = new Image(); i.src = src; await i.decode()
        const c = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }).getContext('2d'); c.drawImage(i, 0, 0)
        const { data } = c.getImageData(0, 0, i.width, i.height); let dark = 0, coloured = 0
        for (let k = 0; k < data.length; k += 4) { const [r, g, b] = data.subarray(k, k + 3); if (r + g + b < 300) dark++; if (Math.max(r, g, b) - Math.min(r, g, b) > 30) coloured++ }
        return { dark: dark / data.length * 4, coloured: coloured / data.length * 4, corner: [...data.subarray(0, 4)].join() }
      }, picture)
      assert.ok(colours.dark > .003 && colours.coloured < .002 && colours.corner === '255,255,255,255', JSON.stringify(colours))
      // In a text the source stays.
      assert.match(readFileSync(await exportTo(t, 'latex', 'diagram.tex'), 'utf8'), /graph LR/)
      // A template that has gone is said, and nothing is written.
      rmSync(template)
      await t.app.evaluate(({ dialog }) => { globalThis.__said = []; dialog.showErrorBox = (_t, text) => globalThis.__said.push(text) })
      await t.saveTo(join(t.work, 'none.docx'))
      await t.cmd('export', 'docx')
      for (let i = 0; i < 100 && !(await t.app.evaluate(() => globalThis.__said.length)); i++) await t.page.waitForTimeout(50)
      assert.match(await t.app.evaluate(() => globalThis.__said[0]), /找不到 Word 模板：\n.*模板 1\.docx/)
      assert.equal(existsSync(join(t.work, 'none.docx')), false)
      await t.cmd('wordTemplate', '')
      await wait(t, () => window.__app.settings.wordTemplate === '')
      assert.equal(await t.text(), md)
    },
    'a diagram with a caption is a figure in Word as a picture is': async (t) => {
      writeFileSync(join(t.work, 'small.png'), png(200, 100))
      await t.load('![甲甲](small.png)\n\n```mermaid\ngraph LR\nA --> B\n```\n\n图 2　流程\n\n```wavedrom\n{ signal: [{ name: "a", wave: "01" }] }\n```\n\n图 3　**时序**\n\n见[图 3](#时序)。\n')
      const { stdout } = spawnSync('C:/Windows/System32/tar.exe', ['-xOf', await exportTo(t, 'docx', 'captions.docx'), 'word/document.xml'], { encoding: 'utf8' })
      const paragraphs = [...stdout.matchAll(/<w:p\b[^]*?<\/w:p>/g)].map(([x]) => `${/w:pStyle w:val="([^"]*)"/.exec(x)?.[1]} ${x.includes('<w:drawing') ? '□' : [...x.matchAll(/<w:t[^>]*>([^<]*)/g)].map((m) => m[1]).join('')}`)
      assert.deepEqual(paragraphs.slice(0, 6), ['CaptionedFigure □', 'ImageCaption 图 1　甲甲', 'CaptionedFigure □', 'ImageCaption 图 2　流程', 'CaptionedFigure □', 'ImageCaption 图 3　时序'])
      assert.ok(!stdout.includes('<w:tbl>') && stdout.includes('w:anchor="时序"') && stdout.includes('w:name="时序"'))
      // LaTeX counts them itself, so all have to be figures there.
      const tex = readFileSync(await exportTo(t, 'latex', 'captions.tex'), 'utf8')
      assert.deepEqual([...tex.matchAll(/\\caption\{([^\n]*)\}\r?\n/g)].map((m) => m[1]), ['甲甲', '流程', '\\textbf{时序}'])
    },
    'a picture taller than a page of Word is made to fit': async (t) => {
      for (const [name, w, h] of [['tall', 700, 4000], ['phone', 1080, 2400], ['small', 200, 100], ['column', 400, 800]]) writeFileSync(join(t.work, name + '.png'), png(w, h))
      await t.load('![](tall.png)\n\n<img src="phone.png" width="50%">\n\n![](phone.png)\n\n![](small.png)\n\n![](column.png)\n')
      const { stdout } = spawnSync('C:/Windows/System32/tar.exe', ['-xOf', await exportTo(t, 'docx', 'tall.docx'), 'word/document.xml'], { encoding: 'utf8' })
      const sizes = [...stdout.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"/g)].map((m) => [m[1] / 9525, m[2] / 9525])
      assert.equal(sizes.length, 5)
      for (const [, h] of sizes) assert.ok(h <= 860, JSON.stringify(sizes))
      assert.ok(Math.abs(sizes[1][0] - 280) < 2, 'its own width stays')
      assert.ok(sizes[3][0] >= 200 && sizes[3][0] < 270)
      for (const [i, shape] of [4000 / 700, 2400 / 1080, 2400 / 1080].entries()) assert.ok(Math.abs(sizes[i][1] / sizes[i][0] - shape) < .05)
    },
    'an export works although the folder of the document is gone or has a long name': async (t) => {
      const deep = join(t.work, ...Array.from({ length: 6 }, (_, i) => i + 'x'.repeat(48)))
      mkdirSync(deep, { recursive: true })
      writeFileSync(join(deep, 'deep.md'), 'deep\n')
      await open(t, `${deep.slice(t.work.length + 1)}/deep.md`.replace(/.*[\\/]/, (x) => x)).catch(() => {})
      await t.page.evaluate((p) => window.__app.openPath(p), join(deep, 'deep.md'))
      await wait(t, () => window.__app.name === 'deep.md')
      assert.ok(existsSync(await exportTo(t, 'docx', 'deep.docx')))
      await t.page.evaluate((p) => window.__app.openPath(p), join(t.work, 'a.md'))
      await wait(t, () => window.__app.name === 'a.md')
    },
    'nothing in a table gets lost on the way in': async (t) => {
      writeFileSync(join(t.work, 't.md'), '| A | B |\n|---|---|\n| $\\|x\\|$ | 0,5 |\n| `a \\| b` | 7 |\n')
      execFileSync('pandoc', ['-f', 'gfm+tex_math_dollars', '-o', 'bars.docx', 't.md'], { cwd: t.work })
      await importFrom(t, 'bars.docx')
      assert.deepEqual(await t.page.evaluate(() => [...document.querySelectorAll('#write tr')].map((r) => r.cells.length + ' ' + r.cells[1].innerText.trim())), ['2 B', '2 0,5', '2 7'])
      const cell = '<td>eins <img src="pic 1.png"></td><td>zwei</td>'
      writeFileSync(join(t.work, 'fig.html'), `<h1>t</h1><figure><table><tr><th>A</th><th>B</th></tr><tr>${cell}</tr></table><figcaption>Unterschrift</figcaption></figure><figure><img src="pic 1.png"><p>Text dazu</p></figure><figure><a href="b.md"><img src="pic 1.png"></a><figcaption>Bild</figcaption></figure>`)
      const text = await importFrom(t, 'fig.html')
      for (const word of ['eins', 'zwei', 'Unterschrift', 'Text dazu', '![Bild](']) assert.ok(text.includes(word), word + '\n' + text)
      assert.equal(await t.page.evaluate(() => document.querySelectorAll('#write table').length), 1)
    },
    'the title of a table is one in Word and LaTeX too, and comes back as it was': async (t) => {
      const md = '# 题\n\n表 1　**参数**\n\n| 名称 | 数值 |\n| --- | ---: |\n| 甲 | 1 |\n\n| 没有表题 |\n| --- |\n| 1 |\n\n表 2　结果\n\n| 名称 | 数值 |\n| --- | ---: |\n| 乙 | 2 |\n\n见[表 2](#结果)。\n'
      await t.load(md)
      const word = await exportTo(t, 'docx', 'titles.docx')
      const { stdout } = spawnSync('C:/Windows/System32/tar.exe', ['-xOf', word, 'word/document.xml'], { encoding: 'utf8' })
      const paragraphs = [...stdout.matchAll(/<w:p\b[^]*?<\/w:p>/g)].map(([x]) => `${/w:pStyle w:val="([^"]*)"/.exec(x)?.[1]} ${[...x.matchAll(/<w:t[^>]*>([^<]*)/g)].map((m) => m[1]).join('')}`)
      assert.deepEqual(paragraphs.filter((x) => /表 \d　/.test(x)), ['TableCaption 表 1　参数', 'TableCaption 表 2　结果'])
      assert.ok(stdout.includes('w:anchor="结果"') && stdout.includes('w:name="结果"'))
      assert.deepEqual([...stdout.matchAll(/<w:tblPr>[^]*?<\/w:tblPr>/g)].map(([x]) => x.includes('<w:jc w:val="center"/>')), [true, false, true])
      const styles = spawnSync('C:/Windows/System32/tar.exe', ['-xOf', word, 'word/styles.xml'], { encoding: 'utf8' }).stdout
      const style = (id) => new RegExp(`<w:style [^>]*w:styleId="${id}"[^]*?</w:style>`).exec(styles)[0]
      assert.ok(/<w:spacing [^>]*><w:jc w:val="center"\/>/.test(style('Caption')) && !/<w:i\b/.test(style('Caption')) && /w:sz w:val="21"/.test(style('Caption')), style('Caption'))
      assert.match(style('Figure'), /<w:basedOn [^>]*>\s*<w:pPr><w:jc w:val="center"\/><\/w:pPr>/)
      for (const id of ['TableCaption', 'ImageCaption']) assert.match(style(id), /<w:basedOn w:val="Caption"/)
      const tex = readFileSync(await exportTo(t, 'latex', 'titles.tex'), 'utf8')
      assert.deepEqual([...tex.matchAll(/thetable\}\{(\d)\}|\\caption\{(.*?)\}(?:\\label|\\tabularnewline)/g)].map((m) => m[1] ?? m[2]), ['1', '\\textbf{参数}', '2', '结果'])
      const back = await importFrom(t, 'titles.docx')
      assert.match(back, /\n\n表 1　\*\*参数\*\*\n\n\|/)
      assert.match(back, /\n\n表 2　结果\n\n\|/)
      assert.ok(!/\n\s*: 表|Table:/.test(back), back)
    },
    'pictures come in from a file whose name has blanks and brackets, and missing ones keep their address': async (t) => {
      writeFileSync(join(t.work, 'src.md'), '![图注](<pic 1.png>)\n\n文 ![缺](missing.png) 字\n')
      execFileSync('pandoc', ['-o', 'my report (1) 50%.html', 'src.md'], { cwd: t.work })
      await t.page.evaluate(() => window.cinnabar.setSettings({ imageInsertAction: 'none' }))
      const text = await importFrom(t, 'my report (1) 50%.html')
      assert.match(text, /!\[图注\]\([^\s()]*%20%281%29%2050%25\.assets\/[^\s()]+\.png\)/)
      assert.match(text, /文 !\[缺\]\(missing\.png\) 字/)
      await wait(t, () => document.querySelector('#write .md-image img')?.naturalWidth > 0)
      await t.page.evaluate(() => window.cinnabar.setSettings({ imageInsertAction: 'copyToFolder' }))
    },
    'references and pictures of LaTeX lead somewhere': async (t) => {
      copyFileSync(join(t.work, 'pic 1.png'), join(t.work, 'photo.png'))
      writeFileSync(join(t.work, 'refs.tex'), `\\documentclass{article}\\begin{document}
\\section{引言 A}\\label{sec:a} 见第~\\ref{sec:a}~节，式~\\eqref{eq:x}，图~\\ref{f}。
\\begin{equation}\\label{eq:x} x \\in y \\end{equation} 后文。
\\begin{figure}\\includegraphics{photo}\\caption{图题}\\label{f}\\end{figure}
\\end{document}`)
      const text = await importFrom(t, 'refs.tex')
      assert.match(text, /\[1\]\(#引言-a\)/)
      assert.match(text, /式\s\\eqref\{eq:x\}/)
      assert.match(text, /\n\n\$\$\n\\begin\{equation\}[^$]+\n\$\$\n\n后文/)
      assert.match(text, /!\[图题\]\([^)]+\.png\)/)
      assert.ok(!text.includes('data-reference'), text)
      await wait(t, () => document.querySelector('#write .md-image img')?.naturalWidth > 0)
      assert.ok((await t.page.innerText('#write')).replace(/\s/g, " ").includes("式 (1)"))
    },
    'a text of several files comes in whole, but nothing from another computer': async (t) => {
      mkdirSync(join(t.work, 'part'))
      const secret = join(t.work, 'part').replace(/^(\w):/, '\\\\127.0.0.1\\$1$')
      writeFileSync(join(t.work, 'part/secret.tex'), 'GEHOLT')
      copyFileSync(join(t.work, 'pic 1.png'), join(t.work, 'part/secret.png'))
      writeFileSync(join(t.work, 'part/one.tex'), 'Erster \\input{part/two}')
      writeFileSync(join(t.work, 'part/two.tex'), 'Zweiter')
      writeFileSync(join(t.work, 'part/code.py'), 'print(1)\n')
      writeFileSync(join(t.work, 'own.sty'), '\\newcommand{\\mein}{Makro}\n')
      const inTex = secret.replaceAll('\\', '/')
      writeFileSync(join(t.work, 'whole.tex'), `\\documentclass{article}\\usepackage{own}\\begin{document}
A \\input{part/one.tex} B % \\input{part/code.py}

\\lstinputlisting[language=Python]{part/code.py}

\\mein{} \\input{${inTex}/secret.tex} \\includegraphics{${inTex}/secret.png} \\includegraphics{${inTex.replace('//', '/\\string\\')}/secret.png}
\\end{document}
`)
      const tex = await importFrom(t, 'whole.tex')
      assert.match(tex, /A Erster Zweiter B/)
      assert.match(tex, /print\(1\)/)
      assert.match(tex, /Makro/)
      assert.doesNotMatch(tex, /GEHOLT/)
      writeFileSync(join(t.work, 'part/list.csv'), 'eins,zwei\ndrei,vier\n')
      writeFileSync(join(t.work, 'part/more.txt'), 'Mehr *Text*\n')
      writeFileSync(join(t.work, 'whole.rst'), `Anfang

.. include:: part/more.txt

.. include:: part/code.py
   :code: python

.. csv-table:: Titel
   :header-rows: 1
   :file: part/list.csv

.. csv-table:: Fremd
   :file: ${inTex}/list.csv

.. image:: /\\${secret.slice(2)}/secret.png

Ende
`)
      const rst = await importFrom(t, 'whole.rst')
      for (const x of [/Anfang/, /Mehr \*Text\*/, /``` ?python\nprint\(1\)/, /eins[\s\S]*vier/, /Ende/]) assert.match(rst, x)
      assert.equal(rst.match(/vier/g).length, 1)
      assert.doesNotMatch(rst, /\/user-images\//)
      writeFileSync(join(t.work, 'whole.org'), 'Anfang\n\n#+INCLUDE: "part/code.py" src python\n\n#+INCLUDE: "part/more.txt"\n\nEnde\n')
      const org = await importFrom(t, 'whole.org')
      for (const x of [/``` ?python\nprint\(1\)/, /Mehr/, /Ende/]) assert.match(org, x)
    },
    'Word documents come in with title, pictures and formulas': async (t) => {
      writeFileSync(join(t.work, 'src.md'), '---\ntitle: 总标题\nsubtitle: 副标题\nauthor: 作者\n---\n\n# 第一节\n\n行内 $x^2$ 公式\n\n$$\\frac{a}{b}$$\n\n![图注](<pic 1.png>)\n')
      execFileSync('pandoc', ['-o', 'in.docx', 'src.md'], { cwd: t.work })
      const text = await importFrom(t, 'in.docx')
      assert.match(text, /^# 总标题\n\n副标题\n\n作者\n\n# 第一节\n/)
      assert.match(text, /行内 \$x\^\{?2\}?\$ 公式/)
      assert.match(text, /\$\$\s*\\frac\{a\}\{b\}\s*\$\$/)
      assert.match(text, /!\[图注\]\(/)
      await wait(t, () => document.querySelector('#write .md-image img')?.naturalWidth > 0)
      mkdirSync(join(t.work, '导入'))
      await t.saveTo(join(t.work, '导入/文.md'))
      assert.ok(await t.page.evaluate(() => window.__app.save()))
      assert.match(readdirSync(join(t.work, '导入/asset/文/image'))[0], /^第一节-1-.+\.png$/)
      assert.match(readFileSync(join(t.work, '导入/文.md'), 'utf8'), /!\[图注\]\(asset\/文\/image\/第一节-1-/)
    },
    'web pages and tables in the old encoding come in readable': async (t) => {
      writeFileSync(join(t.work, 'page.html'), gbk('<html><head><meta charset="gbk"><title>页</title></head><body><h1>网页</h1><p>正文<img src="pic 1.png"></p><iframe src="a.md"></iframe></body></html>'))
      const text = await importFrom(t, 'page.html')
      assert.match(text, /# 网页/)
      assert.match(text, /正文!\[\]\(/)
      assert.doesNotMatch(text, /开始/)
      await wait(t, () => document.querySelector('#write .md-image img')?.naturalWidth > 0)
      assert.match(await importFrom(t, 'data.csv'), /张三/)
    },
    'of a web page the text comes in, and nothing of what was only there for its looks': async (t) => {
      writeFileSync(join(t.work, 'blog.html'), '<!DOCTYPE html><html><head><meta charset="utf-8"><title>调试笔记 | 某站</title></head><body><div id="page"><main><div class="post"><h1 id="t">调试笔记 <a class="anchor" href="#t">#</a></h1>' +
        '<p>先看<span class="hl">片选</span>，按 <kbd>F5</kbd>，<span style="color:#d0402b">红</span>，见<a href="#two">后面</a><sup class="footnote-ref"><a href="#fn1" id="fnref1">[1]</a></sup>。</p>' +
        '<div class="highlight"><pre class="chroma"><code class="language-verilog"><span class="k">assign</span> cs = 0;\n</code></pre></div><div class="highlight highlight-source-python"><pre>print(1)</pre></div>' +
        '<div align="center"><p>居中</p></div><h2 id="two">第二 节</h2><p>完。</p><section class="footnotes"><ol><li id="fn1"><p>脚注。<a href="#fnref1">↩︎</a></p></li></ol></section></div></main></div></body></html>')
      assert.equal((await importFrom(t, 'blog.html')).trim(), '# 调试笔记\n\n先看片选，按 <kbd>F5</kbd>，<span style="color:#d0402b">红</span>，见[后面](#第二-节)[^1]。\n\n``` verilog\nassign cs = 0;\n```\n\n``` python\nprint(1)\n```\n\n<div align="center">\n\n居中\n\n</div>\n\n## 第二 节\n\n完。\n\n[^1]: 脚注。')
    },
    'a book has real formulas, and its links lead to other chapters; it comes back as it went': async (t) => {
      writeFileSync(join(t.work, 'line.png'), png(40, 20))
      writeFileSync(join(t.work, 'book.md'), '# 第一章\n\n![误差曲线](line.png)\n\n$$\nG = \\frac{a}{b} \\tag{1}\n$$\n\n# 第二章\n\n增益 $\\frac{V_o}{V_i}$，见[图 1](#误差曲线)、[式 (1)](#eq-1)、[章](#第一章)。\n')
      await open(t, 'book.md')
      const pages = readZip(readFileSync(await exportTo(t, 'epub', 'book.epub'))).filter((e) => /ch\d+\.xhtml$/.test(e.name.toString())).map((e) => unpack(e).toString())
      assert.equal(pages.length, 2)
      assert.ok(pages.every((p) => p.includes('<math')) && !/\\frac(?![^<]*<\/annotation>)/.test(pages.join('')), 'formulas are MathML')
      for (const id of ['误差曲线', 'eq-1', '第一章']) assert.ok(pages[0].includes(`id="${id}"`) && pages[1].includes(`href="ch001.xhtml#${id}"`), id)
      const text = await importFrom(t, 'book.epub')
      assert.match(text, /!\[误差曲线\]\(/)
      assert.match(text, /\n\$\$\nG = \\frac\{a\}\{b\} \\tag\{1\}\n\$\$\n/)
      assert.match(text, /增益 \$\\frac\{V_o\}\{V_i\}\$，见\[图 1\]\(#误差曲线\)、\[式 \(1\)\]\(#eq-1\)、\[章\]\(#第一章\)。/)
      assert.doesNotMatch(text, /<div|<span/)
    },
    'a drawing without a size of its own is as wide as the text in Word, and Word can open it': async (t) => {
      for (const [name, size] of [['all', 'width="100%" viewBox="0 0 640 200"'], ['box', 'viewBox="0 0 640 200"']]) writeFileSync(join(t.work, name + '.svg'), `<svg xmlns="http://www.w3.org/2000/svg" ${size}><path d="M0 0h640v200H0z"/></svg>`)
      writeFileSync(join(t.work, 'drawings.md'), '![甲](all.svg)\n\n![乙](box.svg)\n\n<img src="all.svg" alt="丙" width="50%" />\n')
      await open(t, 'drawings.md')
      const xml = unpack(readZip(readFileSync(await exportTo(t, 'docx', 'drawings.docx'))).find((e) => e.name.toString() === 'word/document.xml')).toString()
      const sizes = [...xml.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"/g)].map((m) => [Number(m[1]), Number((m[2] / m[1]).toFixed(2))])
      assert.deepEqual(sizes, [[5334000, .31], [5334000, .31], [2667000, .31]])
    }
  } : {})
})

// Files of the profile that someone edited, or that were damaged.
const t = await start({
  open: 'a.md', settings: { zoom: 0, fontSize: 'big' },
  files: { 'a.md': 'fine', '../profile/state.json': '{"bounds":null,"recentFiles":[null,5],"closedFiles":null}', '../profile/conf.user.json': '{"keyBinding":{"save":["Ctrl+S"],"bold":5,"italic":"Ctrl+Alt+I"}}' }
})
try {
  assert.equal(await t.text(), 'fine')
  await t.press('Control+a', 'Control+b')
  assert.equal(await t.text(), '**fine**')
  assert.deepEqual(t.errors, [])
  console.log('  ok    exchange › damaged profile files do not stop the app')
} catch (e) { console.log('  FAIL  exchange › damaged profile files do not stop the app\n        ' + e.message); process.exitCode = 1 } finally { await t.close() }
