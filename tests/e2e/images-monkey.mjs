/** Random editing around images. After every save each image must still be the picture it was, under the name of its place. */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { assert, start } from './harness.mjs'

let seed = Number(process.env.MONKEY_SEED ?? 5)
const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n) }
const svg = (width) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="10"><rect width="100%" height="100%" fill="teal"/></svg>`
const files = { '文.md': '# 甲\n\n一\n\n*  二*\n\n## 乙\n\n三\n\n四\n\n## 丙-3\n\n五\n' }
// Two pictures share each name, so that only their content tells them apart.
for (let i = 0; i < 12; i++) files[`p${i % 2}/图${i >> 1}.svg`] = svg(100 + i)

const t = await start({ files, open: '文.md' })
const log = []
try {
  let used = 0
  let cut = null
  let pasted = 0
  const image = () => { const i = used++ % 12; return { path: join(t.work, `p${i % 2}/图${i >> 1}.svg`), width: 100 + i } }
  const texts = () => t.page.evaluate(() => { const out = []; window.__app.editor.view.state.doc.descendants((n, p) => { if (n.isTextblock) out.push([p, n.content.size]) }); return out })
  const put = async () => {
    const all = await texts()
    const [p, size] = all[rnd(all.length)]
    const at = p + 1 + (rnd(2) ? size : 0)
    await t.page.evaluate((a) => { const { view } = window.__app.editor; const T = view.state.selection.constructor; view.dispatch(view.state.tr.setSelection(T.near(view.state.doc.resolve(a)))); view.focus() }, at)
  }
  for (let round = 0; round < Number(process.env.ROUNDS ?? 60); round++) {
    await put()
    const op = ['insert', 'insert', 'up', 'down', 'type', 'undo', 'redo', 'cut', 'split', 'paste'][rnd(10)]
    log.push(op)
    if (op === 'insert') {
      const { path, width } = image()
      await t.page.evaluate(async ([p, w]) => {
        const { editor, images } = window.__app
        await images.insertPaths([p])
        // The title carries the identity of the picture. Undoing takes it off alone, so there may be others without one.
        editor.setAddresses((r) => { const { view } = editor; return r.to + 1 === view.state.selection.from && view.state.doc.textBetween(r.to, r.to + 1) === ')' ? `${view.state.doc.textBetween(r.from, r.to)} "${w}"` : null }, false)
      }, [path, width])
    } else if (op === 'up') await t.press('Alt+ArrowUp')
    else if (op === 'down') await t.press('Alt+ArrowDown')
    else if (op === 'type') await t.type('字')
    else if (op === 'undo') await t.press('Control+z')
    else if (op === 'redo') await t.press('Control+y')
    else if (op === 'cut') { cut = await t.page.evaluate(() => { const { view } = window.__app.editor; const { $from } = view.state.selection; view.dispatch(view.state.tr.setSelection(view.state.selection.constructor.create(view.state.doc, $from.pos, $from.end()))); return new Promise((r) => setTimeout(() => { const data = new DataTransfer(); window.__app.editor.view.dom.dispatchEvent(new ClipboardEvent('cut', { clipboardData: data, bubbles: true, cancelable: true })); r(['text/plain', 'text/html'].map((k) => [k, data.getData(k)])) }, 30)) }) } else if (op === 'paste' && cut) {
      // The clipboard of the computer is shared with the suites running beside this one.
      await t.page.evaluate((items) => { const data = new DataTransfer(); for (const [k, v] of items) data.setData(k, v); window.__app.editor.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })) }, cut)
      if (cut[0][1].includes('](')) pasted++
      cut = null
    }
    else if (op === 'split') await t.press('Enter')
    if (rnd(3)) continue
    log.push('SAVE')
    assert.ok(await t.page.evaluate(() => window.__app.save()))
    const text = readFileSync(join(t.work, '文.md'), 'utf8')
    let chapter = '文'
    const count = new Map()
    const seen = new Set()
    for (const line of text.split(/\r?\n/)) {
      const h = /^#+(?: (.*))?$/.exec(line)
      if (h) h[1] ??= ''
      if (h) chapter = null // Titles that hold images themselves are checked for the pictures only.
      if (h && !/[![]/.test(h[1])) chapter = h[1].trim().replace(/-(?=\d)/g, '_') || '文'
      for (const m of line.matchAll(/!\[[^\]]*\]\(([^\s)]+)(?: "(\d+)")?\)/g)) {
        const file = join(dirname(join(t.work, '文.md')), decodeURIComponent(m[1]))
        assert.ok(existsSync(file), `missing ${m[1]}`)
        if (m[2]) assert.match(readFileSync(file, 'utf8'), new RegExp(`width="${m[2]}"`), `${m[1]} shows another picture`)
        // An image shown twice is named after its first place.
        if (seen.has(file)) continue
        seen.add(file)
        if (!chapter) continue
        const n = (count.get(chapter) ?? 0) + 1
        count.set(chapter, n)
        assert.ok(m[1].includes(`/${chapter}-${n}-`), `${m[1]} should be ${chapter}-${n}`)
      }
    }
    assert.equal(await t.text(), text.replace(/\r\n/g, '\n'))
    const folder = join(t.work, 'asset/文/image')
    assert.equal(existsSync(folder) ? readdirSync(folder).filter((f) => f.startsWith('~')).length : 0, 0)
  }
  assert.deepEqual(t.errors, [])
  console.log(`  ok    images-monkey › ${log.length} steps, ${pasted} images cut and pasted`)
} catch (e) {
  console.log(`  FAIL  images-monkey › ${log.slice(-12).join(' ')}\n        ${String(e.message).split('\n').slice(0, 14).join('\n        ')}\n${(await t.text().catch(() => '')).slice(0, 1500)}\n${existsSync(join(t.work, 'asset/文/image')) ? readdirSync(join(t.work, 'asset/文/image')).join(' | ') : ''}`)
  process.exitCode = 1
} finally { await t.close() }
