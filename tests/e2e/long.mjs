/** Long documents: blocks out of view are not laid out, and nobody should be able to tell. */
import { assert, suite } from './harness.mjs'

const section = (i) => `## 第 ${i} 节

这一段讲第 ${i} 个量 $x_{${i}} = \\frac{a+${i}}{b}$ 和 $\\sum_{k=1}^{${i}} k^2$，${'文字要长到能折行，这样宽度一变高度也跟着变。'.repeat(1 + (i % 5))}

$$
E_{${i}} = \\int_0^{${i}} \\frac{\\sin x}{x}\\,dx
$$

| 名称 | 说明 |
| --- | --- |
| 甲${i} | ${'这一格很长，'.repeat(6 + (i % 7))} |
| 乙 | 短 |

- 紧凑列表 ${i}
- 第二项
  - 里面一层

1. 宽松列表

2. 第二项

> 引用 ${i}，后面有列表
>
> - 一
>
> - 二

> 只有文字的引用，${'也会折行。'.repeat(20)}

\`\`\`js
const n${i} = ${i}
${'// 一行\n'.repeat(i % 6)}\`\`\`

目标${i}号。
${i % 9 ? '' : `
| ${Array.from({ length: 40 }, (_, k) => `第${k}列`).join(' | ')} |
|${' --- |'.repeat(40)}
| ${Array.from({ length: 40 }, (_, k) => `数值${k}`).join(' | ')} |

$$
\\begin{matrix} ${Array.from({ length: 60 }, (_, k) => `a_{${k}}`).join(' & ')} \\end{matrix}
$$
`}`
const text = '# 长文档\n\n[TOC]\n\n' + Array.from({ length: 90 }, (_, i) => section(i + 1)).join('\n')
const wait = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 15_000 })
const measured = (t) => wait(t, () => window.__app.editor.offscreen.exact)
/** Distance of the paragraph or heading with this text from the upper edge of the window. */
const topOf = (t, s) => t.page.evaluate((x) => Math.round([...document.querySelectorAll('#write > :is(p, h2)')].find((e) => e.textContent.trim() === x).getBoundingClientRect().top - document.getElementById('content').getBoundingClientRect().top), s)
const boxes = (t) => t.page.evaluate(() => { const c = document.getElementById('content'); return [...document.querySelector('#write').children].map((e) => { const r = e.getBoundingClientRect(); return [e.tagName, Math.round(r.top + c.scrollTop), Math.round(r.height)].join(' ') }) })
const frames = (t) => t.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r)))))

await suite('long', { files: { 'long.md': text }, open: 'long.md', settings: { textWidth: 60 } }, {
  'blocks out of view are skipped, and every height is right once measured': async (t) => {
    assert.ok(await t.page.evaluate(() => document.querySelector('.md-long') && getComputedStyle(document.querySelector('#write > p:last-of-type')).contentVisibility === 'auto'))
    // Blocks with a scroll bar of their own are the difficult ones.
    assert.deepEqual(await t.page.evaluate(() => ['.md-table-scroll', '.md-math-block > .md-preview'].map((q) => [...document.querySelectorAll(q)].filter((e) => e.scrollWidth > e.clientWidth).length)), [10, 10])
    await measured(t)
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
    assert.deepEqual(await t.page.evaluate(() => [...document.querySelectorAll('.md-focus, .md-focus-container')].map((e) => getComputedStyle(e).contentVisibility)), ['visible'])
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
      return t.page.evaluate(() => { const c = document.getElementById('content').getBoundingClientRect(); const r = document.querySelector('.md-fences .cm-line').getBoundingClientRect(); return document.elementFromPoint(r.left + 12, c.top + c.height / 2)?.closest('.cm-line')?.textContent ?? 'nothing' })
    }
    for (const lines of [600, 4000]) {
      await t.load('# 代码\n\n```js\n' + Array.from({ length: lines }, (_, i) => `f(${i})`).join('\n') + '\n```\n\n后\n')
      assert.equal(await t.page.evaluate(() => !!document.querySelector('.md-long')), lines > 1000)
      for (const caret of ['后', 'f(3)']) {
        await t.caret(caret)
        const seen = []
        for (const part of [0.3, 0.6, 0.85]) seen.push(await inMiddle(part))
        const at = seen.map((x) => Number(/^f\((\d+)\)$/.exec(x)?.[1] ?? NaN))
        assert.ok(at[0] > lines * 0.2 && at[1] > at[0] && at[2] > at[1], `${lines} lines, caret at ${caret}: ${seen}`)
      }
    }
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
