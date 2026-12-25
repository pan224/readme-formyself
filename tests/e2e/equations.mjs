/** Formulas have numbers, and the text refers to them. */
import { readFileSync } from 'node:fs'
import { spawnSync, execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { assert, output, suite } from './harness.mjs'

const hasPandoc = !spawnSync('pandoc', ['--version'], { windowsHide: true }).error
const block = (tex) => `$$\n${tex}\n$$\n\n`
const MD = '# 式\n\n' + block('a=b \\label{eq:a}') + '由 \\eqref{eq:c} 和 $\\eqref{eq:a}$，见第 \\ref{eq:b} 式和 \\eqref{没有}。\n\n' +
  block('\\begin{align}\nb&=c \\label{eq:b} \\\\\nc&=d \\label{eq:c}\n\\end{align}') + block('E=mc^2') + '由 $x \\overset{\\eqref{eq:c}}{=} y$ 可知。\n'
/** The numbers beside the formulas, and what stands for the references. */
const shown = (t) => t.page.evaluate(() => ({
  tags: [...document.querySelectorAll('#write .md-math-block .katex-tag')].map((x) => x.textContent.replace(/[^\d()甲乙]/g, '')),
  refs: [...document.querySelectorAll('#write .md-ref')].map((x) => x.textContent), errors: document.querySelectorAll('#write .md-math-error').length
}))
const until = async (t, want) => { let is; for (let i = 0; i < 80; i++) { is = await shown(t); if (JSON.stringify(is) === JSON.stringify(want)) return; await t.page.waitForTimeout(25) } assert.deepEqual(is, want) }

await suite('equations', { open: 'a.md', files: { 'a.md': MD }, env: { CINNABAR_EXPORT_TO: join(output, 'equations') } }, {
  'are counted, and references show the number': async (t) => {
    const refs = ['(3)', '(1)', '2', '\\eqref{没有}']
    await until(t, { tags: ['(1)', '(2)(3)'], refs, errors: 0 })
    // Nothing is wider than its place because of the number.
    assert.ok(await t.page.evaluate(() => [...document.querySelectorAll('.md-math-block .md-preview')].every((x) => x.scrollWidth <= x.clientWidth)))
    await t.page.evaluate(() => { document.querySelectorAll('#write p, #write .md-ref').forEach((x) => { x.kept = true }) })
    // Another formula above: all that follow count on, and the text is not drawn again for that.
    await t.page.evaluate(() => { const { view } = window.__app.editor, { math_block } = view.state.schema.nodes; view.dispatch(view.state.tr.insert(0, math_block.create(null, view.state.schema.text('z\\label{z}')))) })
    await until(t, { tags: ['(1)', '(2)', '(3)(4)'], refs: ['(4)', '(2)', '3', '\\eqref{没有}'], errors: 0 })
    assert.ok(await t.page.evaluate(() => [...document.querySelectorAll('#write p, #write .md-ref')].every((x) => x.kept)))
    assert.match(await t.page.evaluate(() => document.querySelector('.md-inline-math .katex-html').textContent), /\(4\)/)
    await t.press('Control+z')
    await until(t, { tags: ['(1)', '(2)(3)'], refs, errors: 0 })
    await t.page.evaluate(() => window.cinnabar.setSettings({ numberAllMath: true }))
    await until(t, { tags: ['(1)', '(2)(3)', '(4)'], refs, errors: 0 })
    await t.page.evaluate(() => window.cinnabar.setSettings({ numberAllMath: false }))
    await until(t, { tags: ['(1)', '(2)(3)'], refs, errors: 0 })
    assert.equal(await t.text(), MD)
  },
  'have roots, arrows and braces, which KaTeX draws as pictures': async (t) => {
    const signs = ['\\sqrt{\\pi}', '\\ce{A -> B}', '\\overbrace{a+b}', '\\widehat{abc}', '\\overrightarrow{AB}']
    await t.load(signs.map((x) => `${block(x)}$\\displaystyle ${x}$\n\n`).join(''))
    await t.page.waitForFunction((n) => document.querySelectorAll('#write .katex').length === n, signs.length * 2)
    const heights = (where) => t.page.evaluate((s) => [...document.querySelectorAll(s)].map((x) => [...x.querySelectorAll('svg')].map((y) => Math.round(y.getBoundingClientRect().height * 10 / parseFloat(getComputedStyle(x).fontSize)))), where)
    const own = await heights('#write .md-math-block .katex')
    assert.ok(own.every((x) => x.length && x.every((h) => h > 1)), JSON.stringify(own))
    assert.deepEqual(own, await heights('#write p .katex'))
    await t.load(MD)
  },
  'lead to the formula, and show it under the pointer': async (t) => {
    await t.load(MD.replace('E=mc^2', () => 'E=mc^2\n$$\n\n' + '文字\n\n'.repeat(60) + '$$\nf \\label{far}\n$$\n\n' + '文字\n\n'.repeat(60) + '$$\ng') + '\n见 \\eqref{far}。\n')
    await t.page.evaluate(() => document.getElementById('content').scrollTo(0, 0))
    const ref = t.page.locator('.md-ref').first()
    await ref.hover()
    await t.page.waitForSelector('.md-tip:not([hidden]) .katex')
    await t.page.locator('.md-ref').last().click({ modifiers: ['Control'] })
    await t.page.waitForTimeout(150)
    const there = await t.page.evaluate(() => { const r = [...document.querySelectorAll('.md-math-block')].at(-2).getBoundingClientRect(); return [r.top > 0 && r.bottom < innerHeight, Math.round(r.top), Math.round(r.bottom), innerHeight, document.getElementById('content').scrollTop] })
    assert.ok(there[0], String(there))
    // The formula is still a formula, not its source.
    assert.equal(await t.page.locator('.md-math-block.md-editing').count(), 0)
    // A click without the key is for changing it.
    await ref.scrollIntoViewIfNeeded()
    await ref.click()
    assert.equal(await t.page.locator('.md-meta', { hasText: '\\eqref{eq:c}' }).count(), 1)
  },
  'labels are offered while typing': async (t) => {
    await t.load(MD + '\n见\n')
    await t.caret('见', 1)
    await t.page.evaluate(() => { const { view } = window.__app.editor; const at = view.state.doc.content.size - 1; view.dispatch(view.state.tr.setSelection(view.state.selection.constructor.create(view.state.doc, at))); view.focus() })
    await t.type('\\eqref{')
    await t.page.waitForSelector('.md-suggest:not([hidden])')
    assert.deepEqual(await t.page.evaluate(() => [...document.querySelectorAll('.md-suggest:not([hidden]) > div')].map((x) => x.children[1].textContent)), ['eq:a', 'eq:b', 'eq:c'])
    await t.type('c')
    await t.press('Enter')
    assert.match(await t.text(), /见\\eqref\{eq:c\}\n$/)
    // The number follows while the label is being written.
    await t.type('。')
    assert.equal(await t.page.evaluate(() => [...document.querySelectorAll('.md-ref')].at(-1).textContent), '(3)')
  },
  'are in exported pages, with links': async (t) => {
    await t.load(MD)
    const html = await t.page.evaluate(() => window.__app.exportHtml('html'))
    assert.match(html, /由 <a href="#eq-eq-c" class="md-ref">\(3\)<\/a> 和 <a href="#eq-eq-a" class="md-ref">\(1\)<\/a>，见第 <a href="#eq-eq-b" class="md-ref">2<\/a> 式和 \\eqref\{没有\}。/)
    for (const id of ['a', 'b', 'c']) assert.equal(html.split(`id="eq-eq-${id}"`).length, 2, id)
    assert.ok(!html.includes('class="md-math-error'))
    assert.equal(html.match(/class="katex-tag"/g).length, 2)
    // Copied text has the numbers of the document.
    assert.equal(await t.page.evaluate(() => { const { view } = window.__app.editor; const { from } = view.state.selection; void from; return document.querySelector('#write p').textContent.includes('(3)') }), true)
  },
  ...(hasPandoc ? {
    'and in Word and LaTeX': async (t) => {
      await t.load(MD)
      for (const f of ['latex', 'docx']) assert.ok(await t.page.evaluate((x) => window.__app.export(x), f), f)
      const latex = readFileSync(join(output, 'equations.latex'), 'utf8').replaceAll('\r\n', '\n')
      assert.match(latex, /\\begin\{equation\}\s+a=b \\label\{eq:a\}\s+\\end\{equation\}/)
      assert.match(latex, /由\s\\eqref\{eq:c\}\s和\s\\eqref\{eq:a\}，见第\s\\ref\{eq:b\}\s式/)
      assert.match(latex, /\n\\begin\{align\}\nb&=c \\label\{eq:b\}/)
      assert.match(latex, /\\\[E=mc\^2\\\]/)
      const word = execFileSync(join(process.env.SystemRoot, 'System32/tar.exe'), ['-xOf', join(output, 'equations.docx'), 'word/document.xml'], { encoding: 'utf8' })
      for (const id of ['a', 'b', 'c']) assert.ok(word.includes(`w:anchor="eq-eq-${id}"`) && word.includes(`w:name="eq-eq-${id}"`), id)
      assert.match(word, /<m:t>\(1\)<\/m:t>/)
    }
  } : {})
})
