/** Random editing with a fixed seed: nothing may throw, and what is saved must read back as what is shown. */
import { assert, suite } from './harness.mjs'

const seedBase = Number(process.env.MONKEY_SEED ?? 1)
const steps = Number(process.env.MONKEY_STEPS ?? 250)
const START = '# Title\n\nSome **bold** text and `code`.\n\n- a\n- b\n  1. c\n\n> quote\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n```js\nlet x\n```\n\n$$\nx\n$$\n\nlast\n'
const KEYS = ['Enter', 'Enter', 'Backspace', 'Delete', 'Tab', 'Shift+Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Shift+ArrowRight', 'Shift+ArrowDown', 'Control+a', 'Control+z', 'Control+y', 'Control+Enter', 'Shift+Enter', 'Control+Home', 'Control+End', 'Control+Backspace']
const TEXT = ['word ', '**b** ', '*', '`', '# ', '- ', '1. ', '> ', '[ ] ', '```', '$$', '| x | y |', '---', '中文', '[l](u)', '![i](a.png)', '(', '"', '\\', '<b>', ':', '[toc]', '~~']
const CMDS = ['strong', 'em', 'code', 'strike', 'underline', 'highlight', 'quote', 'bulletList', 'orderedList', 'taskList', 'taskDone', 'codeBlock', 'mathBlock', 'paragraph', 'heading1', 'heading2', 'indent', 'outdent', 'moveUp', 'moveDown', 'deleteBlock', 'selectLine', 'selectScope', 'selectWord', 'insertAfter', 'insertBefore', 'hr', 'clearFormat', 'tableRowBelow', 'tableColAfter', 'tableDeleteRow', 'tableDeleteCol', 'footnote', 'sourceMode', 'alert',
  ['diagram', 'wave'], ['diagram', 'register'], ['diagram', 'timing'], ['diagramCaption'], ['tableTitle'], ['numbering', '-'], ['numbering', '.'], ['numbering', null], ['align', 'center'], ['align', 'center'], ['align', 'right'], ['align', 'left'], ['textColor', '#d0402b'], ['textColor', '#3a76d2'], ['textColor', null], ['textSize', '150%'], ['textSize', null], ['imageWidth', 50], ['imageWidth', 0]]

await suite('monkey', {}, {
  ['random editing, seed ' + seedBase]: async (t) => {
    let s = seedBase * 7919
    const rnd = (n) => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >> 8) % n }
    await t.load(START)
    const log = []
    const lost = []
    for (let i = 0; i < steps; i++) {
      const kind = rnd(10)
      const act = kind < 5 ? ['press', KEYS[rnd(KEYS.length)]] : kind < 8 ? ['type', TEXT[rnd(TEXT.length)]] : ['cmd', CMDS[rnd(CMDS.length)]]
      log.push(act.join(' '))
      await t[act[0]](...[act[1]].flat())
      if (i % 10 === 9) {
        const r = await t.page.evaluate(() => {
          const e = window.__app.editor
          if (e.source) return null
          e.view.state.doc.check()
          const text = e.getText()
          const now = e.view.dom.innerText.length
          return { text, now }
        })
        if (t.errors.length) throw new Error(`after ${log.slice(-12).join(' | ')}: ${t.errors.join('\n')}`)
        if (r) {
          // What was saved must read back as what is on screen. Loading resets the caret, which only adds variety.
          const [was, now] = await t.page.evaluate((text) => {
            const e = window.__app.editor
            const blank = (n) => n.type.name === 'paragraph' && !n.textContent.trim()
            const shape = (n) => n.isTextblock ? [n.type.name, n.attrs.level, n.textContent.replace(/\\([!-/:-@[-`{-~])/g, '$1').replace(/^[ \t]+/gm, '').trim()] : [n.type.name, n.attrs.checked ?? n.attrs.align, n.children.filter((c) => !blank(c)).map(shape)]
            const blocks = () => { return shape(e.view.state.doc)[2].map((x) => JSON.stringify(x)) }
            // Left out: block syntax typed but not confirmed with Enter (it becomes that block when read again),
            // "$$" inside a formula, HTML edited until it no longer is any, and blank lines within one paragraph, which have no notation.
            let skip = /^(?:\W|\d+\. |\[\^\d\]: )*(?:\[toc\]|\[[^\]\n]+\]:\s*\S.*|\$\$.*\$\$|<b>.*|<u>)\s*$/im.test(text)
            e.view.state.doc.descendants((n, _p, parent) => { if (n.type.name === 'html_block' ? !/^\s*<[a-z/!?]/i.test(n.textContent) : parent?.type.name === 'list_item' && parent.firstChild === n && /^\[[ x]\] /i.test(n.textContent)) skip = true; if (n.type.name === 'math_block' ? n.textContent.includes('$$') : n.type.name === 'paragraph' && /\S[ \t]*\n[ \t]*\n/.test(n.textContent)) skip = true })
            if (skip) { e.load(text); return [[], []] }
            const was = blocks()
            e.load(text)
            return [was, blocks()]
          }, r.text)
          const at = was.findIndex((x, k) => x !== now[k])
          if (at >= 0 || was.length !== now.length) lost.push({ was: was.slice(Math.max(0, at), at + 2), now: now.slice(Math.max(0, at), at + 2), text: r.text.slice(0, 700), after: log.slice(-10).join(' | ') })
        }
      }
      if (i % 60 === 59) { if (await t.page.evaluate(() => !!window.__app.editor.source)) await t.cmd('sourceMode'); await t.load(START) }
    }
    assert.equal(lost.length, 0, `${lost.length} mismatches: ${JSON.stringify(lost.sort((a, b) => a.text.length - b.text.length).slice(0, 3), null, 1)}`)
  }
})
