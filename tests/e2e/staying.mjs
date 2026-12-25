/** The text stays where it is while heights above it become known or change: pictures, folding, dragging, zoom, clicks, jumps. */
import { assert, start, suite } from './harness.mjs'

const some = '有一些内容要折行。'
const settle = (t) => t.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
const measured = (t) => t.page.waitForFunction(() => window.__app.editor.offscreen.exact, null, { timeout: 15_000 })
const size = (t, w, h = 760) => t.app.evaluate(({ BrowserWindow }, [x, y]) => BrowserWindow.getAllWindows()[0].setContentSize(x, y), [w, h])
/** Loaded as when a file is opened, on top of one that is short. */
const load = async (t, text) => { await t.page.evaluate((x) => { window.__app.editor.load('空'); window.__app.editor.load(x) }, text); await settle(t) }
/** The first paragraph, item or heading in view, by its number in the page, and how far it is from the edge. */
const top = (t) => t.page.evaluate(() => {
  const edge = document.getElementById('content').getBoundingClientRect().top
  const all = [...document.querySelectorAll('#write p, #write h1, #write h2')]
  const i = all.findIndex((x) => x.getBoundingClientRect().bottom > edge + 1)
  return { i, text: all[i].textContent.slice(0, 14), off: Math.round(all[i].getBoundingClientRect().top - edge), height: all[i].getBoundingClientRect().height }
})
const go = (t, i, by = 0) => t.page.evaluate(([n, d]) => { const c = document.getElementById('content'); c.scrollTop += document.querySelectorAll('#write p, #write h1, #write h2')[n].getBoundingClientRect().top - c.getBoundingClientRect().top + d }, [i, by])
/** Paragraphs that lie at the edge may lose or win a line. */
const same = (a, b, what) => assert.ok(a.i === b.i && Math.abs(a.off - b.off) <= Math.max(3, a.height), `${what}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`)
const bmp = (w, h, c) => {
  const row = w * 3 + ((4 - (w * 3) % 4) % 4)
  const b = Buffer.alloc(54 + row * h, c)
  b.write('BM', 0)
  for (const [v, at] of [[b.length, 2], [0, 6], [54, 10], [40, 14], [w, 18], [h, 22]]) b.writeUInt32LE(v, at)
  b.writeUInt16LE(1, 26)
  b.writeUInt16LE(24, 28)
  b.fill(0, 30, 54)
  return b
}
const make = (name) => Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`${name}${i}.bmp`, bmp(900, 400 + (i % 5) * 90, 40 + i * 9)]))
const pictures = make('q')
const withPictures = (words, name = 'q') => '# 图\n\n' + Array.from({ length: 16 }, (_, i) => `图 ${i} 前面的字，${some.repeat(words + i % 9)}\n\n![图${i}](${name}${i}.bmp)\n\n图 ${i} 后面的字。${some.repeat(words)}`).join('\n\n') + '\n'
const plain = (n) => '# 字\n\n' + Array.from({ length: n }, (_, i) => `第 ${i} 段，${some.repeat(2 + i % 13)}`).join('\n\n') + '\n'

await suite('staying', { files: { 'a.md': '空', ...make('r') }, open: 'a.md', settings: { sidebarVisible: true, sidebarMode: 'outline', toolboxShown: true, textWidth: 80 } }, {
  'documents with pictures open where they were left': async (t) => {
    const loaded = (x) => x.page.waitForFunction(() => { const all = [...document.querySelectorAll('#write img')].filter((x) => x.src); return all.length && all.every((x) => x.complete && x.naturalWidth) }, null, { timeout: 15_000 })
    for (const name of ['short.md', 'long.md']) {
      const other = await start({ files: { [name]: name === 'short.md' ? withPictures(4) : withPictures(110), ...pictures }, open: name })
      let again
      try {
        await loaded(other)
        await measured(other)
        const spot = await other.page.evaluate(() => [...document.querySelectorAll('#write p, #write h1, #write h2')].findIndex((x) => x.textContent.startsWith('图 10 前面')))
        await go(other, spot, 11)
        await other.page.waitForTimeout(900)
        const before = await top(other)
        await other.close({ keep: true })
        again = await start({ reuse: other, open: name, settings: null })
        await loaded(again)
        await again.page.waitForTimeout(400)
        await measured(again)
        const now = await top(again)
        assert.ok(before.text === now.text && Math.abs(before.off - now.off) <= 3, `${name}: ${JSON.stringify(before)} -> ${JSON.stringify(now)}`)
      } finally { await (again ?? other).close() }
    }
  },
  'short paragraphs do not run away while they are measured': async (t) => {
    const lines = ['“你来了。”', '“嗯。”', '他没有再说话，只是把灯拨亮了一点。', '“外面还在下雨吗？”', '“停了。”', '两个人都笑了起来，院子里的猫也跟着叫了一声。', '“那就好。”']
    const text = '# 雨夜\n\n' + Array.from({ length: 12 }, (_, c) => `## 第 ${c + 1} 章\n\n` + Array.from({ length: 150 }, (_, i) => lines[(i * 5 + c) % 7]).join('\n\n')).join('\n\n') + '\n'
    for (const chapter of [12, 11]) {
      await load(t, text)
      await t.page.locator('.outline-item').nth(chapter).click()
      await settle(t)
      const before = await top(t)
      await measured(t)
      await t.page.waitForTimeout(150)
      same(before, await top(t), `chapter ${chapter}`)
    }
  },
  'after folding the toolbox and changing the width of the text': async (t) => {
    for (const [name, text] of [['short', plain(90)], ['long', plain(330)]]) for (const first of [() => t.cmd('toggleToolbox'), () => t.cmd('foldToolbox'), () => t.cmd('textWidth', 70)]) {
      await size(t, 1500)
      await t.cmd('textWidth', 85)
      await t.page.evaluate(() => window.__app.patch({ sidebarVisible: true, toolboxShown: true, toolboxOpen: true }))
      await load(t, text)
      await measured(t)
      await go(t, 40, 5)
      await settle(t)
      const before = await top(t)
      await first()
      await settle(t)
      await measured(t)
      same(before, await top(t), name)
      await t.cmd('toggleSidebar')
      await settle(t)
      same(before, await top(t), `${name}, side bar`)
      await size(t, 1100)
      await t.page.waitForTimeout(150)
      same(before, await top(t), `${name}, window`)
    }
  },
  'while the edge of the side bar or window is dragged within a long list': async (t) => {
    await t.page.evaluate(() => window.__app.patch({ sidebarVisible: true, toolboxShown: false }))
    const rest = plain(200).slice(5)
    for (const [name, big] of [['list', Array.from({ length: 160 }, (_, i) => `- 第 ${i} 项，${some.repeat(4 + i % 9)}`).join('\n')], ['quote', Array.from({ length: 80 }, (_, i) => `> 引文 ${i}，${some.repeat(4 + i % 9)}`).join('\n>\n')]]) {
      await size(t, 1300)
      await load(t, `# 长\n\n${big}\n\n${rest}`)
      await measured(t)
      await go(t, 60, 8)
      await settle(t)
      const before = await top(t)
      const x = await t.page.evaluate(() => document.querySelector('.sidebar-resizer').getBoundingClientRect().left + 3)
      await t.page.mouse.move(x, 400)
      await t.page.mouse.down()
      await t.page.mouse.move(x + 220, 400, { steps: 12 })
      same(before, await top(t), `${name}, side bar`)
      await t.page.mouse.move(x, 400, { steps: 12 })
      await t.page.mouse.up()
      await settle(t)
      for (let w = 1250; w >= 900; w -= 50) { await size(t, w); await t.page.waitForTimeout(16) }
      await t.page.waitForTimeout(100)
      same(before, await top(t), `${name}, window`)
      await size(t, 1300)
      await t.page.waitForTimeout(150)
      const back = await top(t)
      assert.ok(before.i === back.i && Math.abs(before.off - back.off) <= 2, `${name}, back again: ${JSON.stringify([before, back])}`)
    }
  },
  'when zoom makes the lines wrap anew': async (t) => {
    await size(t, 1000)
    await t.page.evaluate(() => window.__app.patch({ sidebarVisible: false }))
    for (const n of [90, 330]) {
      await load(t, plain(n))
      await measured(t)
      await go(t, 60, 6)
      await settle(t)
      const before = await top(t)
      for (const z of ['zoomOut', 'zoomOut', 'zoomIn', 'zoomIn', 'zoomIn', 'zoomOut']) { await t.cmd(z); await t.page.waitForTimeout(250); await settle(t); same(before, await top(t), `${n} paragraphs, ${z}`) }
    }
    await t.page.evaluate(() => window.__app.patch({ zoom: 1 }))
  },
  'under the mouse at a click': async (t) => {
    const text = '# 引用\n\n' + Array.from({ length: 260 }, (_, i) => `> 引用 ${i}\n>\n> ${some.repeat(3 + i % 23)}\n>\n> - 一 ${i}\n> - 二\n\n1. 松散 ${i}\n\n2. 第二项 ${some.repeat(5)}\n\n普通的一段文字。`).join('\n\n') + '\n'
    let early = 0
    for (const part of [0.55, 0.33, 0.7, 0.48]) {
      await load(t, text)
      await t.page.evaluate((x) => { const c = document.getElementById('content'); c.scrollTop = c.scrollHeight * x }, part)
      await settle(t)
      const p = await t.page.evaluate(() => {
        const c = document.getElementById('content').getBoundingClientRect()
        window.__e = [...document.querySelectorAll('#write > p')].find((x) => { const r = x.getBoundingClientRect(); return r.top > c.top + 120 && r.bottom < c.bottom - 120 })
        const r = window.__e?.getBoundingClientRect()
        return r && { x: r.x + 20, y: r.y + r.height / 2, top: r.top }
      })
      if (!p) continue
      early += await t.page.evaluate(() => +!window.__app.editor.offscreen.exact)
      await t.page.mouse.click(p.x, p.y)
      await settle(t)
      const y = await t.page.evaluate(() => window.__e.getBoundingClientRect().top)
      assert.ok(Math.abs(y - p.top) <= 2, `at ${part}: ${p.top} -> ${y}`)
    }
    assert.ok(early, 'all was measured too soon')
  },
  'at a match, however many pictures are still to come': async (t) => {
    // Ones that have not been loaded before.
    await load(t, withPictures(110, 'r'))
    await t.cmd('find')
    await t.page.locator('#find-bar input').first().fill('后面的字')
    await t.press('Enter')
    await t.press('Shift+F3', 'Shift+F3', 'Shift+F3')
    await measured(t)
    await t.page.waitForTimeout(300)
    const [y, height] = await t.page.evaluate(() => { const c = document.getElementById('content').getBoundingClientRect(); return [document.querySelector('.ProseMirror-active-search-match').getBoundingClientRect().top - c.top, c.height] })
    assert.ok(y > 0 && y < height - 20, `${y} of ${height}`)
    await t.press('Escape')
  },
  'heights are learnt after source mode and after replacing everything': async (t) => {
    const heights = () => t.page.evaluate(() => { const c = document.getElementById('content'); const now = c.scrollHeight; c.classList.remove('md-long'); const real = c.scrollHeight; c.classList.add('md-long'); return Math.abs(now - real) })
    await load(t, plain(330))
    await t.cmd('sourceMode')
    await t.page.waitForTimeout(400)
    await t.cmd('sourceMode')
    await measured(t)
    assert.ok(await heights() <= 3)
    await t.cmd('replace')
    await t.page.locator('#find-bar input').first().fill('有一些')
    await t.page.locator('#find-bar input').nth(1).fill('这里原来只有一些，现在有了很多很多')
    await t.page.waitForTimeout(200)
    await t.page.getByRole('button', { name: '全部替换' }).click()
    await t.page.waitForFunction(() => window.__app.editor.getText().includes('很多很多'))
    await t.page.waitForTimeout(400)
    await measured(t)
    assert.ok(await heights() <= 3, 'after replacing')
    await t.press('Escape')
  },
  'in the middle of the window with the typewriter': async (t) => {
    await load(t, plain(330))
    await measured(t)
    await t.cmd('typewriterMode')
    await t.caret('第 200 段', 30)
    const off = () => t.page.evaluate(() => { const v = window.__app.editor.view; const c = v.coordsAtPos(v.state.selection.head); const b = document.getElementById('content').getBoundingClientRect(); return Math.round((c.top + c.bottom) / 2 - b.top - b.height / 2) })
    for (const key of ['a', 'Enter', 'b', 'Enter', 'Enter']) {
      await t.press(key)
      await settle(t)
      await settle(t)
      assert.ok(Math.abs(await off()) <= 2, `after ${key}: ${await off()}`)
    }
    await t.cmd('typewriterMode')
  },
  'cards and bars': async (t) => {
    await load(t, '四个文字')
    await t.cmd('wordCount')
    assert.equal(await t.page.locator('.word-count').count(), 1)
    await t.press('Escape')
    assert.equal(await t.page.locator('.word-count').count(), 0)
    await size(t, 520, 600)
    await t.page.evaluate(() => window.__app.patch({ sidebarVisible: true }))
    await t.cmd('replace')
    await settle(t)
    const out = await t.page.evaluate(() => {
      const bar = document.querySelector('#find-bar')
      const b = bar.getBoundingClientRect()
      return [...bar.querySelectorAll('button, input')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > Math.min(b.right, innerWidth) + 1 || r.left < b.left - 1 || r.bottom > b.bottom + 1 || r.height > 30) }).map((e) => e.title || e.textContent)
    })
    assert.deepEqual(out, [])
    await t.press('Escape')
  }
})
