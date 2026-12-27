import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { check, type Disk } from '../../src/check/check'
import { parseInline, type InlineNode } from '../../src/renderer/editor/inline'
import { linkDefs, parseMarkdown } from '../../src/renderer/editor/parse'
import { ALERTS, n } from '../../src/renderer/editor/schema'
import { DIAGRAMS } from '../../src/renderer/editor/diagrams'
// @ts-expect-error A script without types.
import { checker, reference } from '../../build/skill.mjs'

const read = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8')
const disk: Disk = { exists: (p) => ['图/a.png', '别的.md'].includes(p), read: (p) => (p === '别的.md' ? '# 4. AGC — 自动增益\n' : null) }
/** What is said about a text, as `line level`, with those words that tell which rule it was. */
const said = (text: string, proof = false) => check(text, disk, proof).map((f) => `${f.line} ${f.level} ${f.text}`)

describe('the checker for documents', () => {
  it('sees a formula that is none because of a blank', () => {
    const warns = (text: string) => said(text).length
    for (const bad of ['设 $ x $ 为输入。', '设 $x $ 为输入。', '由 $ a_1 $ 可知。', '由 $ y = kx $ 可知。', '由 $ \\alpha $ 可知。']) expect([bad, warns(bad)]).toEqual([bad, 1])
    for (const good of ['设 $x$ 为输入。', '单价 $ 5，运费 $ 6。', '改 `$ x $` 那一行。', '变量 $ 和 $ 都不算。', '从 $5 到 $ 9 不等。', '环境变量 $HOME 和 $PATH 都要设。', '一个月 $5，密钥在 `$API_KEY` 里。']) expect([good, warns(good)]).toEqual([good, 0])
  })
  it('says nothing about what is right', () => {
    expect(said([
      '---', 'title: 对', '---', '', '# 对', '', '[toc]', '', '见式 \\eqref{eq:a} 和注[^一]，精度约 3~5 m，常温~高温、低温~常温，10^3 个，电压 $U_{\\text{输出}}$ 和 $电压=5$，`$ x $`，花了 $5 和 $10。来源[3][4]。', '',
      '$$', 'a = \\sqrt{b} \\label{eq:a}', '$$', '', '[这里](#对)、[那里](别的.md#4-agc--自动增益)、[公式](#eq-eq-a)、[网](https://a.b)、[规][范]。', '', '[范]: https://a.b', '',
      '![一张图](图/a.png)', '', '| 甲 | 乙 |', '| :-- | --: |', '| `a\\|b` | 1.25 |', '| $\\|x\\|$ | 10.5 |', '', '> [!NOTE]', '> 注', '', '<div align="center">', '', '**粗**', '', '</div>', '',
      '```mermaid', 'graph LR', '  A["甲（一）"] --> B[(库)]', '  B -- 是(默认) --> C{"满意(否)"}', '  subgraph 模块 ["模块 (一)"]', '  D([x])', '  end', '  C -->|"a(b)"| End[结束]', '```', '', '```mermaid', 'sequenceDiagram', '  A->>B: 发送；接收(1) #35; 甲', '```', '', '正文<!-- 记 -->。', '', '[^一]: 注', ''
    ].join('\n'), true)).toEqual([])
  })
  it.each<[string, string, number, string, RegExp]>([
    ['a formula with a mistake', '甲\n\n$$\n\\frac{a}{\n$$\n', 4, 'error', /公式排不出来/],
    ['a formula in the text with a mistake', '甲\n\n乙 $\\foo{x}$\n', 3, 'error', /公式排不出来：Undefined control sequence: \\foo/],
    ['blanks inside the signs of a formula', '设 $ \\alpha $ 为角\n', 1, 'error', /不能有空格/],
    ['the signs of LaTeX', '设 \\(x\\) 为\n', 1, 'error', /不是公式/],
    ['a reference to no formula', '见 \\eqref{没有}\n', 1, 'error', /没有公式/],
    ['a number used twice', '$$\na \\tag{1}\n$$\n\n$$\nb \\tag{1}\n$$\n', 6, 'warn', /用了两次/],
    ['a link to no formula', '见[式 (2)](#eq-2)。\n\n$$\na \\tag{1}\n$$\n', 1, 'error', /没有叫“#eq-2”.*#eq-1/],
    ['a label used twice', '$$\na \\label{x}\n$$\n\n$$\nb \\label{x}\n$$\n', 6, 'error', /用了两次/],
    ['a mark without its note', '甲[^a]\n', 1, 'error', /没有脚注/],
    ['a note without its mark', '甲\n\n[^a]: 注\n', 3, 'warn', /没有在正文里引用/],
    ['a link to no heading', '# 误差分析\n\n[见](#误差分折)\n', 3, 'error', /是不是 #误差分析/],
    ['a link to no heading of another document', '[见](别的.md#没有)\n', 1, 'error', /别的\.md 里没有/],
    ['a file that is not there', '[见](没有.md)\n', 1, 'error', /文件不存在/],
    ['a picture that is not there', '![图](没有.png)\n', 1, 'error', /图片不存在/],
    ['a place on this computer', '![图](C:/a.png)\n', 1, 'warn', /绝对路径/],
    ['cells that get lost', '| a | b |\n| - | - |\n| 1 | 2 |\n| x|y | 2 |\n', 4, 'error', /多出来的在别处会丢掉/],
    ['a table without its second line', '| a | b |\n| 1 | 2 |\n', 1, 'error', /表格没有被认出来/],
    ['a title behind the mark of an alert', '> [!NOTE] 标题\n> 甲\n', 1, 'error', /提示框/],
    ['Markdown in HTML', '甲\n\n<div align="center">\n**粗**\n</div>\n', 3, 'warn', /留空行/],
    ['a block of code without its end', '甲\n\n```js\na\n', 3, 'error', /没有结束/],
    ['a comment without its end', '甲\n\n<!-- 记\n\n乙\n', 3, 'error', /注释没有/],
    ['brackets in a diagram', '```mermaid\ngraph LR\n  A[甲(一)] --> B\n```\n', 3, 'error', /加引号/],
    ['brackets in a diamond', '```mermaid\ngraph LR\n  B --> A{满意(否)} --> B\n```\n', 3, 'error', /\{"满意\(否\)"\}/],
    ['brackets in a circle', '```mermaid\ngraph LR\n  A((开始(1))) --> B\n```\n', 3, 'error', /\(\("开始\(1\)"\)\)/],
    ['brackets at an arrow', '```mermaid\ngraph LR\n  B -->|是(默认)| C\n```\n', 3, 'error', /\|"是\(默认\)"\|/],
    ['brackets in the title of a group', '```mermaid\ngraph LR\n  subgraph 模块 (一)\n  D\n  end\n```\n', 3, 'error', /subgraph 名字/],
    ['a node with the name of a key word', '```mermaid\ngraph LR\n  A --> end[结束]\n```\n', 3, 'error', /关键字/],
    ['an end too many', '```mermaid\ngraph LR\n  A --> B\n  end\n```\n', 4, 'error', /多了一个 end/],
    ['a semicolon in a message', '```mermaid\nsequenceDiagram\n  A->>B: 发送; 接收\n```\n', 3, 'error', /分号/],
    ['a blank in an address', '[链接](sub/other doc.md)\n', 1, 'error', /写成 \[链接\]\(<sub\/other doc\.md>\)/],
    ['names of variables that become a formula', '设 $PATH和$HOME\n', 1, 'warn', /成了公式/],
    ['a blank before the last sign of a formula', '设 $\\alpha $ 为角\n', 1, 'error', /不能有空格/],
    ['a diagram of no kind', '```mermaid\nfoo\n```\n', 2, 'error', /不认识/],
    ['a timing diagram that cannot be read', '甲\n\n```wavedrom\n{ signal: [\n  { name: "a", wave: "p" }\n  { name: "b", wave: "p" }\n] }\n```\n', 6, 'error', /时序图画不出来：第 3 列的 \{ 读不懂/],
    ['an arrow in a timing diagram that is not drawn', '```wavedrom\n{ signal: [\n  { name: "a", wave: "01", node: "a" }\n], edge: ["a->c"] }\n```\n', 4, 'error', /点 c 不在/],
    ['a timing diagram of another language', '```timing\n{ signal: [] }\n```\n', 1, 'warn', /用 wavedrom/],
    ['links of other programs', '[[别的]]\n', 1, 'warn', /不是链接语法/],
    ['lines broken by hand', '这一行写到这里就被人为地断开了，\n后面接着写。\n', 1, 'warn', /换行/],
    ['a sign that is off', '水是 H~2~O\n', 1, 'warn', /下标/],
    ['a colour that is not seen', '<span style="color:yellow">甲</span>\n', 1, 'hint', /看不清/],
    ['a wall of text', `# 甲\n\n${'一二三四五六七八九。'.repeat(31)}\n`, 3, 'hint', /310 个字.*分成两三段/],
    ['too much that is bold', '# 甲\n\n先看**甲**，再看**乙**，然后**丙**，最后**丁**。\n', 3, 'hint', /4 处加粗/],
    ['a paragraph all in bold', `# 甲\n\n**${'一二三四五六七八九。'.repeat(7)}**\n`, 3, 'hint', /整段都加粗/],
    ['sentences in a table', `# 甲\n\n| 甲 | 乙 | 丙 |\n| - | - | - |\n| 1 | 2 | ${'一二三四五六七八九，'.repeat(8)} |\n`, 3, 'hint', /80 个字的长句/],
    ['a table with too much side by side', `# 甲\n\n|${' 一二三四五六七八九十 |'.repeat(7)}\n|${' - |'.repeat(7)}\n|${' 甲 |'.repeat(7)}\n`, 3, 'hint', /7 列/],
    ['a title as long as a sentence', '# 甲\n\n乙\n\n## 这个标题把整节要讲的事情从头到尾都说了一遍所以在大纲里根本放不下\n', 5, 'hint', /标题有/],
    ['a pictograph in a title', '# 甲\n\n乙\n\n## 🚀 开始\n', 5, 'hint', /表情/],
    ['lines between chapters', '# 甲\n\n乙\n\n---\n\n## 丙\n\n丁\n\n---\n\n## 戊\n', 5, 'hint', /2 条分隔线/],
    ['chapters without a word before them', '# 甲\n\n[toc]\n\n## 乙\n\n一\n\n## 丙\n\n二\n\n## 丁\n', 5, 'hint', /先写一两句/],
    ['lists in lists in lists', '# 甲\n\n- 乙\n  - 丙\n    - 丁\n      - 戊\n', 6, 'hint', /第四层/]
  ])('finds %s', (_name, text, line, level, words) => {
    const found = check(text, disk, false).filter((f) => f.level !== 'hint' || level === 'hint')
    expect(found.map((f) => [f.line, f.level])).toEqual([[line, level]])
    expect(found[0].text).toMatch(words)
  })
  it('leaves the look of a page alone where it is right', () => {
    const numbers = `| 次数 |${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((x) => ` ${x} |`).join('')}\n|${' ---: |'.repeat(10)}\n| 误差 |${' 0.12 |'.repeat(9)}`
    expect(said(`# 甲\n\n一句话。\n\n${numbers}\n\n- **乙**：一\n- **丙**：二\n- **丁**：三\n- **戊**：四\n\n***\n\n## 己（v2™）\n\n${'一二三四五六七八九。'.repeat(20)}\n`)).toEqual([])
  })
  it('proofreads Chinese, if it is to', () => {
    expect(said('速度的的确是 5km\n', true).length).toBeGreaterThan(0)
    expect(said('速度的的确是 5km\n')).toEqual([])
  })
  it('copes with anything', () => {
    for (const x of ['', '\n', '---', '```', '$$', '| |', '> [!', '\uFEFF# a\r\n\r\n$$\r\nx\r\n$$\r\n', '<!--', '- '.repeat(300), '['.repeat(3000)]) expect(() => check(x, disk)).not.toThrow()
  })
})

describe('the reference of the help menu', () => {
  const text: string = reference()
  it('has nothing wrong in it, and neither has the guide', () => {
    expect(check(text, null)).toEqual([])
    expect(check(read('src/renderer/guide.md'), null)).toEqual([])
  })
  it('shows every kind of block and text there is', () => {
    const { doc } = parseMarkdown(text)
    const blocks = new Set<string>(), inline = new Set<string>(), alerts = new Set<string>(), drawn = new Set<string>()
    const refs = new Map<string, NonNullable<ReturnType<typeof linkDefs> extends Iterable<[string, infer R]> ? R : never>>()
    const notes = new Set<string>()
    doc.descendants((x) => { if (x.type === n.link_def) for (const [k, v] of linkDefs(x.textContent)) refs.set(k, v); if (x.type === n.footnote_def) notes.add(x.attrs.label) })
    doc.descendants((x) => {
      blocks.add(x.type.name)
      if (x.attrs.alert) alerts.add(x.attrs.alert)
      if (x.type === n.fence && DIAGRAMS.has(x.attrs.lang)) drawn.add(x.attrs.lang)
      if (x.isTextblock && !x.type.spec.code) { const go = (l: InlineNode[]) => { for (const y of l) { inline.add(y.type); go(y.children) } }; go(parseInline(x.textContent, { math: true, sub: false, sup: false, highlight: true, refs, notes })) }
    })
    expect(Object.keys(n).filter((x) => x !== 'doc' && !blocks.has(x))).toEqual([])
    // Off unless the reader wants them, and shown as HTML.
    expect(['strong', 'em', 'del', 'mark', 'code', 'math', 'link', 'image', 'autolink', 'url', 'footnote', 'emoji', 'ref', 'escape', 'entity', 'html', 'htmltag', 'comment', 'break'].filter((x) => !inline.has(x))).toEqual([])
    expect([...alerts].sort()).toEqual([...ALERTS].sort())
    // `flowchart` is another name of `flow`.
    expect([...DIAGRAMS].filter((x) => !drawn.has(x))).toEqual(['flowchart'])
  })
})

describe('the skill', () => {
  it('has the checker and the reference as they are now; if not, run `npm run skill`', async () => {
    expect(read('skills/cinnabar-markdown/references/syntax.md') === reference()).toBe(true)
    expect(read('skills/cinnabar-markdown/scripts/check.mjs') === await checker()).toBe(true)
  }, 20_000)
  it('keeps its own rules', () => {
    expect(check(read('skills/cinnabar-markdown/SKILL.md'), { exists: (p) => ['references/syntax.md', 'references/layout.md'].includes(p), read: () => null })).toEqual([])
    expect(check(read('skills/cinnabar-markdown/references/layout.md'), null)).toEqual([])
  })
})
