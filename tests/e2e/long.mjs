/** Long documents: blocks out of view are not laid out, and nobody should be able to tell. */
import { assert, suite } from './harness.mjs'
import { boxes, frames, measured, text, topOf, wait } from './long-text.mjs'

await suite('long', { files: { 'long.md': text }, open: 'long.md', settings: { textWidth: 60 } }, {
  'blocks out of view are skipped, and every height is right once measured': async (t) => {
    assert.ok(await t.page.evaluate(() => document.querySelector('.md-long') && getComputedStyle(document.querySelector('#write > p:last-of-type')).contentVisibility === 'auto'))
    await measured(t)
    // Blocks with a scroll bar of their own are the difficult ones. Formulas are not there before their block is drawn.
    assert.deepEqual(await t.page.evaluate(() => ['.md-table-scroll', '.md-math-block > .md-preview'].map((q) => [...document.querySelectorAll(q)].filter((e) => e.scrollWidth > e.clientWidth).length)), [10, 10])
    const skipped = await boxes(t)
    await t.page.evaluate(() => document.getElementById('content').classList.remove('md-long'))
    const plain = await boxes(t)
    await t.page.evaluate(() => document.getElementById('content').classList.add('md-long'))
    const off = plain.flatMap((x, i) => (x === skipped[i] ? [] : [`${i}: ${x} / ${skipped[i]}`]))
    assert.deepEqual(off.slice(0, 5), [])
  },
  'after a change of width the line at the top stays, and heights are measured again': async (t) => {
    await t.page.evaluate(() => { [...document.querySelectorAll('#write > h2')][44].scrollIntoView() })
    await frames(t)
    const before = await topOf(t, '第 45 节')
    for (const w of [70, 80, 90, 75]) { await t.cmd('textWidth', w); await frames(t); assert.ok(Math.abs(await topOf(t, '第 45 节') - before) <= 3, `moved at ${w}%`) }
    assert.equal(await t.page.evaluate(() => window.__app.editor.offscreen.exact), false)
    await measured(t)
    await frames(t)
    assert.ok(Math.abs(await topOf(t, '第 45 节') - before) <= 3, 'moved while heights were measured')
    const skipped = await boxes(t)
    await t.page.evaluate(() => document.getElementById('content').classList.remove('md-long'))
    assert.deepEqual((await boxes(t)).filter((x, i) => x !== skipped[i]).slice(0, 5), [])
    await t.page.evaluate(() => document.getElementById('content').classList.add('md-long'))
  },
  'another theme or text size has other heights': async (t) => {
    const same = async () => {
      await measured(t)
      const skipped = await boxes(t)
      await t.page.evaluate(() => document.getElementById('content').classList.remove('md-long'))
      const plain = await boxes(t)
      await t.page.evaluate(() => document.getElementById('content').classList.add('md-long'))
      assert.deepEqual(plain.filter((x, i) => x !== skipped[i]).slice(0, 5), [])
      return plain.at(-1)
    }
    const first = await same()
    await t.page.evaluate(() => { window.__app.loadTheme('serif') })
    await wait(t, () => document.querySelectorAll('#theme').length === 1 && document.querySelector('#theme').dataset.id === 'serif')
    const second = await same()
    assert.notEqual(second, first)
    await t.page.evaluate(() => { window.__app.patch({ fontSize: 20 }) })
    assert.notEqual(await same(), second)
    await t.page.evaluate(() => { window.__app.patch({ fontSize: 16 }) })
  },
  'the outline leads to the right place before anything is measured, and stays there': async (t) => {
    await t.page.evaluate((x) => { window.__app.editor.load(x); window.__app.editor.jumpToHeading(60) }, text)
    await frames(t)
    const at = await topOf(t, '第 60 节')
    assert.ok(at >= 0 && at < 80, `at ${at}`)
    await measured(t)
    await frames(t)
    assert.ok(Math.abs(await topOf(t, '第 60 节') - at) <= 3, `was ${at}, is ${await topOf(t, '第 60 节')}`)
  },
  'what comes into view is there, however one gets to it': async (t) => {
    // Formulas and code editors are only made just before their block is drawn.
    // What is in the page already would be used again.
    const open = () => t.page.evaluate((x) => { window.__app.editor.load('空'); window.__app.editor.load(x) }, text)
    const missing = () => t.page.evaluate(() => {
      const c = document.getElementById('content').getBoundingClientRect()
      const seen = (e) => { const r = e.getBoundingClientRect(); return r.bottom > c.top && r.top < c.bottom }
      const blocks = [...document.querySelectorAll('#write > *')].filter(seen)
      return blocks.flatMap((b) => [...b.querySelectorAll('.md-later')].map((e) => e.className).concat([...b.querySelectorAll('.md-inline-math')].filter((e) => !e.firstElementChild).map(() => 'empty formula'), b.matches('.md-fences') && !b.querySelector('.cm-line') ? ['no code'] : []))
    })
    await open()
    assert.ok(await t.page.evaluate(() => document.querySelectorAll('.md-later').length) > 100, 'nothing waits')
    for (const part of [0.5, 0.95, 0.2, 0.75, 0.35]) {
      await t.page.evaluate((x) => { const c = document.getElementById('content'); c.scrollTop = c.scrollHeight * x }, part)
      await frames(t)
      assert.deepEqual(await missing(), [], `at ${part}`)
    }
    for (const go of [() => window.__app.editor.jumpToHeading(80), () => { window.__app.run('sourceMode'); window.__app.run('sourceMode') }, () => window.__app.loadTheme('github')]) {
      await open()
      await t.page.evaluate(`(${go})()`)
      await frames(t)
      assert.deepEqual(await missing(), [], String(go))
    }
    await measured(t)
    assert.equal(await t.page.evaluate(() => document.querySelectorAll('.md-later').length), 0)
    assert.equal(await t.text(), text)
  },
  'searching right after opening shows the match': async (t) => {
    await t.page.evaluate((x) => { window.__app.editor.load(x) }, text)
    await t.cmd('find')
    await t.page.locator('#find-bar input').first().fill('目标77号')
    await t.press('Enter')
    await frames(t)
    const inView = () => t.page.evaluate(() => { const m = document.querySelector('.ProseMirror-active-search-match').getBoundingClientRect(); const c = document.getElementById('content').getBoundingClientRect(); return m.height > 0 && m.top >= c.top && m.bottom <= c.bottom })
    assert.ok(await inView())
    await measured(t)
    await frames(t)
    assert.ok(await inView(), 'gone after measuring')
    await t.press('Escape')
  },
  'a formula or code block out of view can be edited, undone and saved': async (t) => {
    await t.page.evaluate((x) => { window.__app.editor.load(x) }, text)
    await measured(t)
    await t.caret('E_{70}', 0)
    await t.page.evaluate(() => { const { view } = window.__app.editor; view.dispatch(view.state.tr.scrollIntoView()) })
    await frames(t)
    await t.type('Q')
    assert.ok((await t.text()).includes('QE_{70}'))
    assert.ok(await t.page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return document.activeElement.closest('.md-math-block') && r.top > 0 && r.bottom < innerHeight }))
    await t.press('Control+z')
    assert.equal(await t.text(), text)
  },
  'the block with the caret is drawn in full, so that hints can stick out': async (t) => {
    await t.caret('这一段讲第 30 个量', 9)
    const shown = () => t.page.evaluate(() => [...document.querySelectorAll('.md-focus, .md-focus-container, .md-focus-container > *')].map((e) => getComputedStyle(e).contentVisibility))
    assert.deepEqual(await shown(), ['visible'])
    await t.page.evaluate(() => {
      const { view } = window.__app.editor
      const p = document.querySelectorAll('#write > blockquote > .tight p')[40]
      view.dispatch(view.state.tr.setSelection(view.state.selection.constructor.near(view.state.doc.resolve(view.posAtDOM(p, 0)))))
    })
    // The quote, the paragraph in its list, and what else is in the quote.
    const inQuote = await shown()
    assert.ok(inQuote.length >= 6 && inQuote.every((x) => x === 'visible'), inQuote.join())
  },
  'reading goes on where it stopped, before anything is measured': async (t) => {
    await measured(t)
    await t.page.evaluate(() => { [...document.querySelectorAll('#write > .md-table-fig')][50].scrollIntoView(); document.getElementById('content').scrollTop += 30 })
    await frames(t)
    const place = await t.page.evaluate(() => window.__app.editor.place)
    const seen = () => t.page.evaluate(() => { const c = document.getElementById('content').getBoundingClientRect().top; return Math.round([...document.querySelectorAll('#write > .md-table-fig')][50].getBoundingClientRect().top - c) })
    const before = await seen()
    await t.page.evaluate(([x, p]) => { window.__app.editor.load(x); window.__app.editor.place = p }, [text, place])
    await frames(t)
    assert.ok(Math.abs(await seen() - before) <= 3, `was ${before}, is ${await seen()}`)
    await measured(t)
    await frames(t)
    assert.ok(Math.abs(await seen() - before) <= 3, `was ${before}, is ${await seen()} after measuring`)
  },
  'source mode and back': async (t) => {
    await t.caret('目标55号', 2)
    await t.cmd('sourceMode')
    await t.cmd('sourceMode')
    await frames(t)
    const at = await t.page.evaluate(() => { const { view } = window.__app.editor; const c = document.getElementById('content').getBoundingClientRect(); const p = view.coordsAtPos(view.state.selection.head); return [view.state.selection.$head.parent.textContent, p.top >= c.top && p.bottom <= c.bottom] })
    assert.deepEqual(at, ['目标55号。', true])
    assert.equal(await t.text(), text)
  },
  'a very long code block shows its lines wherever one scrolls, with the caret in it or not': async (t) => {
    // CodeMirror draws only the lines in view, and learns of scrolling through `relayScrolling`.
    const inMiddle = async (part) => {
      await t.page.evaluate((x) => { const c = document.getElementById('content'); c.scrollTop = c.scrollHeight * x }, part)
      await t.page.waitForTimeout(250)
      const line = () => t.page.evaluate(() => { const c = document.getElementById('content').getBoundingClientRect(); const r = document.querySelector('.md-fences .cm-line').getBoundingClientRect(); return document.elementFromPoint(r.left + 12, c.top + c.height / 2)?.closest('.cm-line')?.textContent ?? 'nothing' })
      // With all suites at once it can take longer; what does not come by itself is still found.
      let seen = await line()
      const began = Date.now()
      while (seen === 'nothing' && Date.now() - began < 3000) { await t.page.waitForTimeout(50); seen = await line() }
      if (process.env.SHOW_WAITS && Date.now() - began > 40) console.log(`        waited ${Date.now() - began} ms more, ${seen}`)
      return seen
    }
    for (const lines of [600, 4000]) {
      await t.load('# 代码\n\n```js\n' + Array.from({ length: lines }, (_, i) => `f(${i})`).join('\n') + '\n```\n\n后\n')
      assert.equal(await t.page.evaluate(() => !!document.querySelector('.md-long')), lines > 1000)
      for (const caret of ['后', 'f(3)']) {
        await t.caret(caret)
        // Bringing the caret into view takes a moment, and would undo scrolling in that very moment.
        await t.page.waitForTimeout(80)
        const seen = []
        for (const part of [0.3, 0.6, 0.85]) seen.push(await inMiddle(part))
        const at = seen.map((x) => Number(/^f\((\d+)\)$/.exec(x)?.[1] ?? NaN))
        assert.ok(at[0] > lines * 0.2 && at[1] > at[0] && at[2] > at[1], `${lines} lines, caret at ${caret}: ${seen}`)
      }
    }
  },
  'going somewhere and changing the width at once leaves one there': async (t) => {
    // The heights of all blocks are learned anew then, and those above must not push the text away.
    await t.load('# 开头\n\n' + Array.from({ length: 160 }, (_, i) => `## 第 ${i + 1} 节\n\n${'文字要长到能折行，这样宽度一变高度也跟着变。'.repeat(1 + (i % 9))}\n\n$$\nE_{${i}} = \\frac{a}{b}\n$$\n\n- 甲${i}\n- 乙${i}\n`).join('\n'))
    const off = await t.page.evaluate(async () => {
      const [e, out] = [window.__app.editor, []]
      const known = async () => { while (!e.offscreen.exact) await new Promise((r) => setTimeout(r, 20)) }
      for (const [k, section] of [120, 8, 90, 16, 130, 24, 60, 12, 140, 20].entries()) {
        await known()
        const h = document.querySelectorAll('#write > h2')[section]
        h.scrollIntoView()
        if (k % 2) await new Promise((r) => requestAnimationFrame(r))
        window.__app.run('textWidth', k % 2 ? 80 : 60)
        await known()
        out.push(Math.round(h.getBoundingClientRect().top - document.getElementById('content').getBoundingClientRect().top))
      }
      return out
    })
    await t.cmd('textWidth', 0)
    assert.deepEqual(off.filter((x) => Math.abs(x) > 1), [], off.join(' '))
  },
  'formatting all of a long text takes no longer than it must': async (t) => {
    // Every change used to go through the whole document: with these many blocks for minutes. The browser draws all that is
    // selected, so right after opening nothing may be completed only because of that.
    const many = Array.from({ length: 900 }, (_, i) => `## 第 ${i} 节\n\n一段 **文字** 和 $x_${i}$。\n\n$$\ny^${i}\n$$\n\n\`\`\`js\nf(${i})\n\`\`\`\n\n- 甲\n- 乙\n`).join('\n')
    await t.load(many)
    const took = await t.page.evaluate(async () => { const start = performance.now(); for (const id of ['selectAll', 'em', 'undo', 'strike']) { window.__app.run(id); await new Promise((r) => requestAnimationFrame(() => setTimeout(r))) } return performance.now() - start })
    console.log(`        ${many.length} characters: all formatted, undone and formatted again in ${Math.round(took)} ms`)
    assert.ok(took < 12_000, `${Math.round(took)} ms`)
    const lines = (await t.text()).split('\n')
    assert.ok(lines.includes('- ~~甲~~') && lines.some((x) => x.startsWith('~~一段 ')), lines.slice(0, 8).join('|'))
    // What is styled is what the text says, also in blocks that kept their decorations.
    const styled = (tag) => t.page.evaluate((x) => new Set([...document.querySelectorAll(`#write > p ${x}`)].map((e) => e.closest('p'))).size, tag)
    assert.deepEqual([await styled('del'), await styled('strong')], [900, 900])
    await t.cmd('undo')
    assert.deepEqual([await styled('del'), await styled('strong')], [0, 900])
  },
  'short documents, and long ones with text flowing around something, are drawn as a whole': async (t) => {
    const long = () => t.page.evaluate(() => !!document.querySelector('.md-long'))
    await t.load('# 短\n\n一段。\n')
    assert.equal(await long(), false)
    await t.load('<p><img src="x.png" align="right"></p>\n\n' + text)
    assert.equal(await long(), false)
    await t.load(text)
    assert.equal(await long(), true)
  }
})
