import { assert, suite } from './harness.mjs'

const apply = async (t, md, sel, id, expected, arg) => {
  await t.load(md)
  await t.caret(sel)
  await t.page.evaluate((n) => {
    const { view } = window.__app.editor
    const s = view.state.selection
    view.dispatch(view.state.tr.setSelection(s.constructor.create(view.state.doc, s.from, s.from + n)))
  }, sel.length)
  await t.cmd(id, arg)
  await t.page.waitForTimeout(60)
  assert.equal(await t.text(), expected, id)
}

await suite('format', { settings: { onLaunch: 'new' } }, {
  'inline toggles': async (t) => {
    await apply(t, 'a word b', 'word', 'strong', 'a **word** b')
    await apply(t, 'a **word** b', 'word', 'strong', 'a word b')
    await apply(t, 'a word b', 'word', 'em', 'a *word* b')
    await apply(t, 'a word b', 'word', 'strike', 'a ~~word~~ b')
    await apply(t, 'a word b', 'word', 'code', 'a `word` b')
    await apply(t, 'a word b', 'word', 'underline', 'a <u>word</u> b')
    await apply(t, 'a <u>word</u> b', 'word', 'underline', 'a word b')
    await apply(t, 'a word b', 'word', 'highlight', 'a ==word== b')
    await apply(t, 'a word b', 'word', 'superscript', 'a <sup>word</sup> b')
    await apply(t, 'a word b', 'word', 'inlineMath', 'a $word$ b')
    await apply(t, 'x **a *b* c** y', 'b', 'clearFormat', 'x a b c y')
  },
  'shortcuts reach commands': async (t) => {
    await t.load('alpha beta')
    await t.caret('alpha', 2)
    await t.press('Control+b')
    assert.equal(await t.text(), '**alpha** beta')
    await t.press('Control+b')
    await t.press('Control+2')
    assert.equal(await t.text(), '## alpha beta')
    await t.press('Control+=')
    assert.equal(await t.text(), '# alpha beta')
    await t.press('Control+0')
    assert.equal(await t.text(), 'alpha beta')
    await t.press('Alt+Shift+Digit5')
    assert.equal(await t.text(), '~~alpha~~ beta')
  },
  'blocks': async (t) => {
    await apply(t, 'one', 'one', 'quote', '> one')
    await apply(t, '> one', 'one', 'quote', 'one')
    await apply(t, 'one', 'one', 'bulletList', '- one')
    await apply(t, '- one', 'one', 'orderedList', '1. one')
    await apply(t, 'one', 'one', 'taskList', '- [ ] one')
    await apply(t, '- [ ] one', 'one', 'taskDone', '- [x] one')
    await apply(t, 'one', 'one', 'alert', '> [!WARNING]\n> one', 'warning')
    await apply(t, 'one\n\ntwo', 'one', 'codeBlock', '```\none\n```\n\ntwo')
    await apply(t, 'one\n\ntwo', 'two', 'moveUp', 'two\n\none')
    await apply(t, '- a\n- b', 'b', 'moveUp', '- b\n- a')
    await apply(t, 'one\n\ntwo', 'one', 'deleteBlock', 'two')
    await apply(t, 'one', 'one', 'insertAfter', 'one')
  },
  'footnote and front matter': async (t) => {
    await t.load('text')
    await t.press('Control+End')
    await t.cmd('footnote')
    await t.type('note')
    assert.equal(await t.text(), 'text[^1]\n\n[^1]: note')
    await t.cmd('frontMatter')
    await t.type('a: 1')
    assert.equal(await t.text(), '---\na: 1\n---\n\ntext[^1]\n\n[^1]: note')
  },
  'link and image from clipboard': async (t) => {
    // The real one belongs to whoever sits at the computer, and to the suites running beside this one.
    await t.app.evaluate(({ ipcMain }) => { ipcMain.removeHandler('read-clipboard-text'); ipcMain.handle('read-clipboard-text', () => 'https://a.b/c') })
    await apply(t, 'see here', 'here', 'link', 'see [here](https://a.b/c)')
    await apply(t, 'see [here](https://a.b/c)', 'here', 'link', 'see here')
    await apply(t, 'pic', 'pic', 'image', '![pic](https://a.b/c)')
    await apply(t, '![pic](a.png)', 'pic', 'imageWidth', '<img src="a.png" alt="pic" width="50%" />', 50)
    await apply(t, '<img src="a.png" alt="pic" style="zoom:50%;" />', 'pic', 'imageSyntax', '![pic](a.png)')
  },
  'tables': async (t) => {
    const T = '| a   | b   |\n| --- | --- |\n| 1   | 2   |\n| 3   | 4   |'
    await apply(t, T, '1', 'tableRowBelow', '| a   | b   |\n| --- | --- |\n| 1   | 2   |\n|     |     |\n| 3   | 4   |')
    await apply(t, T, '1', 'tableColAfter', '| a   |     | b   |\n| --- | --- | --- |\n| 1   |     | 2   |\n| 3   |     | 4   |')
    await apply(t, T, '3', 'moveUp', '| a   | b   |\n| --- | --- |\n| 3   | 4   |\n| 1   | 2   |')
    await apply(t, T, '1', 'moveUp', '| 1   | 2   |\n| --- | --- |\n| a   | b   |\n| 3   | 4   |')
    await apply(t, T, '1', 'tableColRight', '| b   | a   |\n| --- | --- |\n| 2   | 1   |\n| 4   | 3   |')
    await apply(t, T, '1', 'tableDeleteRow', '| a   | b   |\n| --- | --- |\n| 3   | 4   |')
    await apply(t, T, 'a', 'tableDeleteRow', '| 1   | 2   |\n| --- | --- |\n| 3   | 4   |')
    await apply(t, T, '1', 'tableDeleteCol', '| b   |\n| --- |\n| 2   |\n| 4   |')
    await apply(t, T + '\n\nx', '1', 'tableDelete', 'x')
  },
  'table toolbar': async (t) => {
    await t.load('intro\n\n| a   | b   |\n| --- | --- |\n| 1   | 2   |')
    await t.caret('2')
    await t.page.locator('.md-table-tools [data-id=center]').click()
    assert.match(await t.text(), /\| --- \| :-: \|/)
    await t.shot('table')
    await t.page.locator('.md-table-tools [data-id=grid]').click()
    await t.page.locator('.md-grid-cells i[data-r="3"][data-c="3"]').click()
    assert.equal((await t.text()).split('\n').length, 6)
    const handle = await t.page.locator('.md-table-handle-row').boundingBox()
    await t.page.mouse.move(handle.x + 2, handle.y + 10)
    await t.page.mouse.down()
    await t.page.mouse.move(handle.x + 2, handle.y + 60, { steps: 4 })
    await t.page.mouse.up()
    assert.match(await t.text(), /^intro\n\n\| 1 /)
  },
  'clipboard': async (t) => {
    await t.load('x **bold** y\n\n- a\n- b\n\nend')
    await t.press('Control+a', 'Control+c')
    await t.page.waitForTimeout(250)
    const clip = await t.app.evaluate(async ({ clipboard }) => ({ text: await clipboard.readText(), html: await (await clipboard.read())[0].getType('text/html').then((b) => b.text()) }))
    assert.equal(clip.text.replace(/\r\n/g, '\n'), 'x **bold** y\n\n- a\n- b\n\nend')
    assert.match(clip.html, /<strong>bold<\/strong>[\s\S]*<li>a<\/li>/)
    await t.press('Control+x')
    assert.equal((await t.text()).trim(), '')
    await t.page.waitForTimeout(250)
    await t.press('Control+v')
    await t.page.waitForTimeout(100)
    assert.equal((await t.text()).trim(), 'x **bold** y\n\n- a\n- b\n\nend')
  },
  'paste HTML and markdown': async (t) => {
    const paste = (data) => t.page.evaluate((d) => {
      const dt = new DataTransfer()
      for (const [k, v] of Object.entries(d)) dt.setData(k, v)
      window.__app.editor.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    }, data)
    await t.load('')
    await paste({ 'text/html': '<h2>T</h2><p>a <b>b</b> <a href="http://x.y">l</a></p><table><tr><th>h</th></tr><tr><td>c</td></tr></table><pre><code class="language-js">let x</code></pre>', 'text/plain': 'T a b l' })
    const out = await t.text()
    assert.match(out, /^## T\n\na \*\*b\*\* \[l\]\(http:\/\/x\.y\)\n\n\| h +\|/)
    assert.match(out, /```js\nlet x\n```/)
    await t.load('')
    await paste({ 'text/plain': '# H\r\n\r\n1. a\r\n2. b' })
    assert.equal((await t.text()).trim(), '# H\n\n1. a\n2. b')
    await t.load('ab')
    await t.caret('ab', 1)
    await paste({ 'text/plain': 'X' })
    assert.equal(await t.text(), 'aXb')
  },
  'cells are pasted as cells': async (t) => {
    const TABLE = '| A | B |\n| :-: | --: |\n| C | D |\n| E | F |\n'
    /** Selects cells from one text to another, or puts the caret in a cell. */
    const cells = (from, to) => t.page.evaluate(([a, b]) => {
      const { view } = window.__app.editor
      const at = (s) => { let p = -1; view.state.doc.descendants((n, pos) => { if (p < 0 && n.type.name === 'cell_text' && n.textContent === s) p = pos }); return p }
      const box = (s) => view.nodeDOM(at(s) - 1).getBoundingClientRect()
      const [x, y] = [box(a), box(b ?? a)]
      return [[x.x + x.width / 2, x.y + x.height / 2], [y.x + y.width / 2, y.y + y.height / 2]]
    }, [from, to]).then(async ([a, b]) => { await t.page.mouse.move(...a); await t.page.mouse.down(); if (to) await t.page.mouse.move(...b, { steps: 4 }); await t.page.mouse.up() })
    const copyPaste = async (a, b, c, d) => {
      await t.load(TABLE); await cells(a, b)
      const data = await t.page.evaluate(() => { const dt = new DataTransfer(); window.__app.editor.view.dom.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true })); return Object.fromEntries([...dt.types].map((x) => [x, dt.getData(x)])) })
      await cells(c, d)
      await t.page.evaluate((x) => { const dt = new DataTransfer(); for (const [k, v] of Object.entries(x)) dt.setData(k, v); window.__app.editor.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })) }, data)
      return (await t.text()).replace(/ +/g, ' ').trim().split('\n')
    }
    assert.deepEqual(await copyPaste('C', 'D', 'E', 'F'), ['| A | B |', '| :-: | --: |', '| C | D |', '| C | D |'])
    assert.deepEqual(await copyPaste('A', 'E', 'B', 'F'), ['| A | A |', '| :-: | --: |', '| C | C |', '| E | E |'])
    assert.deepEqual(await copyPaste('C', 'D', 'E'), ['| A | B |', '| :-: | --: |', '| C | D |', '| C | D |'])
  },
  'copying part of a block takes only its text': async (t) => {
    const via = async (md, from, len, target, own = {}) => {
      await t.load(md)
      await t.caret(from)
      await t.page.evaluate((n) => { const { view } = window.__app.editor; const s = view.state.selection; view.dispatch(view.state.tr.setSelection(s.constructor.create(view.state.doc, s.from, s.from + n))) }, len)
      const data = await t.page.evaluate(() => { const dt = new DataTransfer(); window.__app.editor.view.dom.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true })); return Object.fromEntries([...dt.types].map((x) => [x, dt.getData(x)])) })
      await t.load(target); await t.caret(own.at ?? 'bar')
      await t.page.evaluate((x) => { const dt = new DataTransfer(); for (const [k, v] of Object.entries(x)) dt.setData(k, v); window.__app.editor.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })) }, data)
      return t.text()
    }
    assert.equal(await via('- hello foo', 'foo', 3, 'bar'), 'foobar')
    assert.equal(await via('# hello foo', 'foo', 3, 'bar'), 'foobar')
    assert.match(await via('see[^1] https://q.org/x :smile:', 'see', 31, '| bar |\n| --- |\n| x |'), /^\| see\[\^1\] https:\/\/q\.org\/x :smile:bar \|/)
  },
  'web pages keep line breaks in code, raised text and plain weight': async (t) => {
    const paste = async (html) => { await t.load(''); await t.page.evaluate((h) => { const dt = new DataTransfer(); dt.setData('text/html', h); dt.setData('text/plain', 'x'); window.__app.editor.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })) }, html); return (await t.text()).trim() }
    assert.equal(await paste('<pre><code>int a;<br>int b;</code></pre>'), '```\nint a;\nint b;\n```')
    assert.equal(await paste('<pre><div>int a;</div><div>int b;</div></pre>'), '```\nint a;\nint b;\n```')
    assert.equal(await paste('<p>10<sup>6</sup> H<sub>2</sub>O</p>'), '10<sup>6</sup> H<sub>2</sub>O')
    assert.equal(await paste('<b style="font-weight:normal"><p>one <b>two</b></p><p>three</p></b>'), 'one **two**\n\nthree')
  },
  'formulas, signs of money and lists of Word stay what they are': async (t) => {
    const paste = async (html) => { await t.load(''); await t.page.evaluate((h) => { const dt = new DataTransfer(); dt.setData('text/html', h); dt.setData('text/plain', 'x'); window.__app.editor.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })) }, html); return (await t.text()).trim() }
    const math = (x) => `<p>甲 <math>${x}</math> 乙</p>`
    for (const [mathml, tex] of [
      ['<mfrac><mn>1</mn><mn>2</mn></mfrac>', '\\frac{1}{2}'],
      ['<msup><mi>x</mi><mn>2</mn></msup><mo>+</mo><msub><mi>y</mi><mrow><mi>i</mi><mo>−</mo><mn>1</mn></mrow></msub>', 'x^2+y_{i-1}'],
      ['<munderover><mo>∑</mo><mrow><mi>i</mi><mo>=</mo><mn>1</mn></mrow><mi>n</mi></munderover><msqrt><mi>a</mi></msqrt>', '\\sum_{i=1}^n\\sqrt{a}'],
      ['<mi>sin</mi><mo>&#x2061;</mo><mi>x</mi><mo>≤</mo><mi>π</mi>', '\\sin x≤π'],
      ['<mover><mi>v</mi><mo>→</mo></mover><mtext> 且 </mtext><mi>rms</mi>', '\\vec{v}\\text{ 且 }\\mathrm{rms}'],
      ['<semantics><mi>x</mi><annotation encoding="application/x-tex">x_0</annotation></semantics>', 'x_0']
    ]) {
      assert.equal(await paste(math(mathml)), `甲 $${tex}$ 乙`)
      assert.equal((await t.page.locator('#write .katex-error').count()), 0, tex)
    }
    assert.equal(await paste('<p>圆 <span class="mwe-math-element"><img class="mwe-math-fallback-image-inline" src="https://w.org/a.svg" alt="{\\displaystyle \\pi r^{2}}"></span></p>'), '圆 $\\pi r^{2}$')
    assert.equal(await paste('<p>变量$PATH和$HOME</p><p>价格 $5 到 $8</p>'), '变量\\$PATH和\\$HOME\n\n价格 $5 到 $8')
    assert.equal((await t.page.locator('#write .katex').count()), 0)
    const item = (level, sign, text) => `<p class=MsoListParagraph style='margin-left:21.0pt;mso-list:l0 level${level} lfo1'><!--[if !supportLists]--><span><span style='mso-list:Ignore'>${sign}<span style='font:7.0pt "Times New Roman"'>&nbsp; </span></span></span><!--[endif]--><span>${text}</span></p>`
    assert.equal(await paste(item(1, 'l', '时钟') + item(2, 'n', '主') + item(2, 'n', '从') + item(1, 'l', '复位') + '<p>文</p>' + item(1, '3)', '丙') + item(1, '4)', '丁')), '- 时钟\n  - 主\n  - 从\n- 复位\n\n文\n\n3. 丙\n4. 丁')
    assert.match(await paste(item(1, '1.1', '条款')), /^1\.1 +条款$/)
    assert.equal(await paste('<pre><div><span>bash</span><button>复制</button></div><div><code class="language-bash">ls -l\n</code></div></pre>'), '```bash\nls -l\n```')
  },
  'code is not merged into text': async (t) => {
    const md = 'para\n\n```py\nif x:\n    # hi\n```\n'
    await t.load(md); await t.caret('para', 4); await t.press('Delete')
    assert.equal(await t.text(), md)
    await t.press('Control+Backspace')
    assert.equal(await t.text(), md)
    const quoted = '> ```\n> code()\n> ```\n>\n> text\n'
    await t.load(quoted); await t.caret('text'); await t.press('Backspace')
    assert.equal(await t.text(), quoted)
    await t.load(md); await t.caret('if x'); await t.press('Control+1')
    assert.equal(await t.text(), md)
    await t.load('p\n\n- one\n- two\n'); await t.press('Control+a'); await t.cmd('codeBlock')
    assert.equal((await t.text()).trim(), '```\np\n- one\n- two\n```')
  },
  'pairs give way to ordinary text': async (t) => {
    const typed = async (md, at, offset, keys) => { await t.load(md); if (at) await t.caret(at, offset); await t.type(keys); return (await t.text()).trim() }
    assert.equal(await typed('', null, 0, 'x = 2 * 3 = 6'), 'x = 2 * 3 = 6')
    assert.equal(await typed('', null, 0, 'costs $5 today'), 'costs $5 today')
    assert.equal(await typed('', null, 0, 'math $x$ and *it* and **b** `c d`'), 'math $x$ and *it* and **b** `c d`')
    assert.equal(await typed('a *foo*', '*foo*', 0, '*'), 'a **foo*')
  },
  'rows keep the alignment of their columns; clearing keeps images and notes': async (t) => {
    await t.load('| a | b |\n| :-: | --: |\n| c | d |\n'); await t.caret('a'); await t.cmd('tableRowAbove')
    assert.match(await t.text(), /\| :-: \| --: \|/)
    await t.cmd('tableRowBelow')
    assert.deepEqual(await t.page.evaluate(() => [...document.querySelectorAll('#write tr')].map((r) => getComputedStyle(r.lastElementChild).textAlign)), ['right', 'right', 'right', 'right'])
    await t.load('see[^1] and **bold** <img src="a.png"> \\*x\\*'); await t.press('Control+a'); await t.cmd('clearFormat')
    assert.equal((await t.text()).trim(), 'see[^1] and bold <img src="a.png"> \\*x\\*')
  },
  'several selected blocks move together': async (t) => {
    await t.load('a\n\nbb\n\nccc\n')
    await t.caret('a')
    await t.press('Shift+ArrowDown', 'Shift+End', 'Alt+ArrowDown')
    assert.equal(await t.text(), 'ccc\n\na\n\nbb\n')
    await t.press('Alt+ArrowUp')
    assert.equal(await t.text(), 'a\n\nbb\n\nccc\n')
    await t.press('Control+a', 'Alt+ArrowDown')
    assert.equal(await t.text(), 'a\n\nbb\n\nccc\n')
  },
  'exported links cannot run scripts or nest': async (t) => {
    const html = async (md) => { await t.load(md); return t.page.evaluate(() => window.__app.exportHtml('html-plain')) }
    assert.doesNotMatch(await html('[x](java&Tab;script:alert(1)) <a href="java&#9;script:alert(1)">y</a>'), /script:/)
    assert.equal((await html('[https://a.com](https://b.com)')).match(/<a /g).length, 1)
    assert.match(await html('Foo::constructor::bar :toString: :smile:'), /Foo::constructor::bar :toString: 😄/)
    const flow = await html('```flow\nst=>start: Click:>javascript:alert(1)\ne=>end: E\nst->e\n```')
    assert.match(flow, /<svg/)
    assert.doesNotMatch(flow, /javascript/)
  },
  'images keep their text, title and other attributes in another size or syntax': async (t) => {
    const after = async (md, ...cmds) => {
      await t.load(md + '\n')
      for (const [id, arg] of cmds) {
        await t.page.evaluate(() => { const { view } = window.__app.editor; view.dispatch(view.state.tr.setSelection(view.state.selection.constructor.create(view.state.doc, 3))) })
        await t.cmd(id, arg)
      }
      return (await t.text()).trim()
    }
    const half = ['imageWidth', 50]
    const full = ['imageWidth', 0]
    assert.equal(await after('![say "hi"](a.png "标题")', half), '<img src="a.png" alt="say &quot;hi&quot;" title="标题" width="50%" />')
    for (const md of ['![say "hi"](a.png "标题")', '![图](<my pic.png>)', '![a](b.png)']) {
      assert.equal(await after(md, half, full), md)
      assert.equal(await after(md, ['imageSyntax'], ['imageSyntax']), md)
    }
    assert.equal(await after('<img src="b.png" width="300" class="k" />', half, ['imageWidth', 80]), '<img src="b.png" class="k" width="80%" />')
    assert.equal(await after('<img src="b.png" width="300" style="float: left; zoom:50%" />', full), '<img src="b.png" style="float:left" />')
    assert.equal(await after(`<img src="b.png" alt="it's" style="zoom:50%;">`, full), "![it's](b.png)")
  }
})
