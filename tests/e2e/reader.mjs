/** Reading: nothing but the text, which no hand can change, and back again as if nothing had been. */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

const wait = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 8000 })
const chapter = (i) => `## ${i} 章\n\n${'读一段话，看看走到了哪里。'.repeat(14 + i % 4 * 6)}\n\n### ${i}.1 小节\n\n- [ ] 还没做\n- [x] 做完了\n\n\`\`\`js\nlet a${i} = ${i}\n\`\`\`\n\n$$\nE_${i} = mc^2\n$$\n\n| 甲 | 乙 |\n|---|---|\n| ${i} | 2 |\n`
const doc = '# 手册\n\n开头有[一个链接](#8-章)，还有[另一篇](b.md)。<!-- 批注 -->脚注[^1]。\n\n' + Array.from({ length: 14 }, (_, i) => chapter(i + 1)).join('\n') +
  '\n```mermaid\ngraph LR\n  A[开始] --> B[结束]\n```\n\n[^1]: 注\n\n最后一句。\n'
const files = { 'a.md': doc, 'b.md': '# 另一篇\n\n' + '第二篇的话。\n\n'.repeat(60), '空.md': '' }
const now = (t) => t.page.evaluate(() => {
  const c = document.getElementById('content')
  const bar = document.getElementById('reader-bar')
  const { editor } = window.__app
  return {
    on: document.body.classList.contains('reader'), top: c.scrollTop, end: c.scrollHeight - c.clientHeight, height: c.clientHeight,
    chapter: bar.querySelector('.reader-chapter').textContent, name: bar.querySelector('b').textContent, said: bar.querySelector('.reader-progress').textContent,
    done: parseFloat(document.querySelector('.thread-done').style.height), size: parseFloat(getComputedStyle(document.getElementById('write')).fontSize), editable: editor.view.editable,
    side: getComputedStyle(document.getElementById('sidebar')).display !== 'none', status: getComputedStyle(document.getElementById('statusbar')).display !== 'none'
  }
})
const settle = (t) => t.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 30)))))
/** What stands at the upper edge, and where. */
const first = (t) => t.page.evaluate(() => {
  const { top } = document.getElementById('content').getBoundingClientRect()
  const el = [...document.getElementById('write').children].find((x) => x.getBoundingClientRect().bottom > top + 30)
  return { i: [...el.parentNode.children].indexOf(el), y: el.getBoundingClientRect().top - top }
})

await suite('reader', { files, open: 'a.md', settings: { sidebarVisible: true, toolboxShown: true, textWidth: 0 } }, {
  'it shows the text and where one is, and goes back to what was': async (t) => {
    const before = { ...await now(t), text: await t.text() }
    assert.ok(before.side && before.status && !before.on)
    await t.press('F6')
    await wait(t, () => document.body.classList.contains('reader'))
    await settle(t)
    const x = await now(t)
    assert.ok(!x.side && !x.status && !x.editable && x.size > before.size * 1.15)
    assert.equal(x.name, 'a')
    assert.match(x.said, /^读到 0%\s余下约 \d+ 分钟$/)
    // The bar stands beside the buttons of the window, and nothing lies over anything.
    const [bar, content] = await t.page.evaluate(() => ['reader-bar', 'content'].map((id) => { const { top, bottom, width } = document.getElementById(id).getBoundingClientRect(); return { top, bottom, width } }))
    assert.ok(bar.top === 0 && content.top >= bar.bottom - 0.5 && content.width === bar.width, JSON.stringify([bar, content]))
    await t.press('Escape')
    await settle(t)
    const after = await now(t)
    assert.ok(after.side && after.status && after.editable && !after.on && after.size === before.size)
    assert.equal(await t.text(), before.text)
    assert.ok(!await t.page.evaluate(() => window.__app.dirty))
  },
  'the page stays where it was, both ways, and the caret is where one has read to': async (t) => {
    await t.caret('最后一句')
    await t.page.evaluate(() => window.__app.editor.showTop(40, 0))
    await settle(t)
    const at = await first(t)
    await t.press('F6'); await settle(t)
    const there = await first(t)
    assert.equal(there.i, at.i)
    assert.ok(Math.abs(there.y - at.y) < 8, JSON.stringify([at, there]))
    await t.press('F6'); await settle(t)
    const back = await first(t)
    assert.equal(back.i, at.i)
    assert.ok(Math.abs(back.y - at.y) < 8, JSON.stringify([at, back]))
    const y = await t.page.evaluate(() => { const { view } = window.__app.editor; return view.coordsAtPos(view.state.selection.head).top - document.getElementById('content').getBoundingClientRect().top })
    assert.ok(y >= 0 && y < back.y + 400, `caret at ${y}`)
    assert.ok(await t.page.evaluate(() => document.activeElement.id === 'write'))
  },
  'the space bar turns pages to the end, and the thread follows': async (t) => {
    await t.press('F6', 'Home'); await settle(t)
    let last = await now(t)
    assert.equal(last.top, 0)
    let pages = 0
    for (; last.top < last.end - 1; pages++) {
      assert.ok(pages < 60)
      await t.press('Space'); await settle(t)
      const x = await now(t)
      assert.ok(x.top > last.top && x.top - last.top <= x.height, `${last.top} → ${x.top}`)
      assert.ok(x.done >= last.done - 0.01, `${last.done} → ${x.done}`)
      last = x
    }
    assert.equal(last.said, '读到 100%')
    assert.equal(last.chapter, '14 章')
    await t.press('Shift+Space'); await settle(t)
    assert.ok((await now(t)).top < last.top)
    // Chapter by chapter, and back.
    await t.press('Home', 'ArrowRight', 'ArrowRight', 'ArrowRight'); await settle(t)
    assert.equal((await now(t)).chapter, '3 章')
    await t.press('ArrowLeft'); await settle(t)
    assert.equal((await now(t)).chapter, '2 章')
  },
  'the chapters are at the edge': async (t) => {
    const x = await t.page.evaluate(() => { const r = document.getElementById('reader-thread').getBoundingClientRect(); return { x: r.right - 9, y: r.top + r.height / 2 } })
    await t.page.mouse.move(x.x, x.y)
    await wait(t, () => !document.querySelector('.thread-list').hidden)
    assert.equal(await t.page.evaluate(() => document.querySelector('.thread-list .now').textContent), '2 章')
    await t.page.locator('.thread-list button', { hasText: /^9 章$/ }).click()
    await settle(t)
    assert.equal((await now(t)).chapter, '9 章')
    // It was a jump, so there is a way back.
    await t.press('Backspace'); await settle(t)
    assert.equal((await now(t)).chapter, '2 章')
    await t.page.mouse.move(400, 300)
    await wait(t, () => document.querySelector('.thread-list').hidden)
  },
  'one click follows a link, and there is a way back': async (t) => {
    await t.press('Home'); await settle(t)
    await t.page.locator('#write a.md-link', { hasText: '一个链接' }).click()
    await settle(t)
    assert.equal((await now(t)).chapter, '8 章')
    await t.press('Alt+ArrowLeft'); await settle(t)
    assert.equal((await now(t)).top, 0)
    await t.page.locator('#write a.md-link', { hasText: '另一篇' }).click()
    await wait(t, () => window.__app.name === 'b.md')
    await settle(t)
    const x = await now(t)
    assert.ok(x.on && !x.editable && x.name === 'b')
    await t.page.locator('#reader-bar button[title^="回到点链接"]').click()
    await wait(t, () => window.__app.name === 'a.md')
    await settle(t)
    assert.ok((await now(t)).on)
  },
  'nothing changes the text, whatever one does': async (t) => {
    const text = await t.text()
    let seed = Number(process.env.MONKEY_SEED ?? 11)
    const random = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return Math.floor(seed / 7) % n }
    const keys = ['a', 'Enter', 'Delete', 'Backspace', 'Tab', 'Control+b', 'Control+v', 'Control+x', 'Control+z', 'Control+Shift+k', 'Control+1', 'Alt+ArrowUp', 'Control+Enter', 'Space', 'PageUp', 'ArrowDown', 'Control+a', 'Control+d', 'F3', 'Control+Shift+x', 'Control+Alt+m']
    const ids = ['strong', 'deleteBlock', 'taskToggle', 'tableRowBelow', 'heading2', 'undo', 'redo', 'clearFormat', 'pastePlain', 'imagesGather', 'textColor', 'align', 'moveDown', 'remark', 'insertAfter']
    await t.page.evaluate(() => { document.getElementById('content').scrollTop = 0 })
    for (let i = 0; i < 90; i++) {
      const what = random(3)
      if (what === 0) await t.press(keys[random(keys.length)])
      else if (what === 1) await t.cmd(ids[random(ids.length)])
      else await t.page.mouse.click(150 + random(700), 60 + random(500), { clickCount: 1 + random(2) })
      if (!(await now(t)).on) await t.press('F6')
      await t.page.evaluate(() => { if (window.__app.name !== 'a.md') window.__app.run('prevTab') })
      await wait(t, () => window.__app.name === 'a.md')
    }
    await t.page.locator('#write .md-task-list-item > input').first().click({ force: true })
    assert.equal(await t.text(), text)
    assert.ok(!await t.page.evaluate(() => window.__app.dirty))
    await t.press('Escape', 'Escape')
  },
  'a diagram comes as near as one wants': async (t) => {
    if (!(await now(t)).on) await t.press('F6')
    await t.page.evaluate(() => document.querySelector('.md-fences[lang=mermaid]').scrollIntoView({ block: 'center' }))
    await wait(t, () => document.querySelector('.md-fences[lang=mermaid] svg .node, .md-fences[lang=mermaid] svg rect'))
    await t.page.locator('.md-fences[lang=mermaid] svg').click()
    await wait(t, () => !document.getElementById('figure').hidden)
    const size = () => t.page.evaluate(() => document.querySelector('.figure-place').shadowRoot.querySelector('svg').getBoundingClientRect().width)
    const [small, large] = [await t.page.evaluate(() => document.querySelector('.md-fences[lang=mermaid] svg').getBoundingClientRect().width), await size()]
    assert.ok(large > small * 1.2, `${small} → ${large}`)
    await t.page.mouse.wheel(0, -100)
    await t.page.waitForTimeout(60)
    assert.ok(await size() > large * 1.1)
    await t.press('Escape')
    assert.ok(await t.page.evaluate(() => document.getElementById('figure').hidden && document.body.classList.contains('reader')))
  },
  'what another program writes arrives, and source mode comes back': async (t) => {
    writeFileSync(join(t.work, 'a.md'), doc.replace('开头有', '新的开头有'))
    await wait(t, () => document.getElementById('write').textContent.includes('新的开头有'))
    assert.ok((await now(t)).on)
    await t.press('Escape')
    await t.press('Control+/')
    assert.ok(await t.page.evaluate(() => !!window.__app.editor.source))
    await t.press('F6'); await wait(t, () => document.body.classList.contains('reader'))
    assert.ok(await t.page.evaluate(() => !window.__app.editor.source))
    await t.press('Escape'); await settle(t)
    assert.ok(await t.page.evaluate(() => !!window.__app.editor.source))
    await t.press('Control+/')
    assert.equal(readFileSync(join(t.work, 'a.md'), 'utf8'), doc.replace('开头有', '新的开头有'))
  },
  'the side bar and an empty document end it': async (t) => {
    await t.press('F6'); await wait(t, () => document.body.classList.contains('reader'))
    await t.press('Control+Shift+l'); await settle(t)
    let x = await now(t)
    assert.ok(!x.on && x.side)
    await t.press('F6'); await wait(t, () => document.body.classList.contains('reader'))
    await t.page.evaluate((p) => window.__app.openPath(p), join(t.work, '空.md'))
    await wait(t, () => window.__app.name === '空.md')
    await settle(t)
    x = await now(t)
    assert.ok(!x.on && x.editable)
    await t.press('F6'); await settle(t)
    assert.ok(!(await now(t)).on)
    await t.type('写字')
    assert.equal((await t.text()).trim(), '写字')
  }
})
