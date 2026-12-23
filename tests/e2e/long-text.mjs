/** A long document with every kind of block that offscreen.ts treats in its own way, and what tests do with it. */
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

> 引用里的紧凑列表：
> - 一
>   - 里面
> - 二
>
> | 甲 | 乙 |
> | --- | --- |
> | ${'长，'.repeat(i % 11)} | 短 |
>
> $$
> q_{${i}}
> $$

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
export const text = '# 长文档\n\n[TOC]\n\n' + Array.from({ length: 90 }, (_, i) => section(i + 1)).join('\n')

export const wait = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 15_000 })
export const measured = (t) => wait(t, () => window.__app.editor.offscreen.exact)
/** Distance of the paragraph or heading with this text from the upper edge of the window. */
export const topOf = (t, s) => t.page.evaluate((x) => Math.round([...document.querySelectorAll('#write > :is(p, h2)')].find((e) => e.textContent.trim() === x).getBoundingClientRect().top - document.getElementById('content').getBoundingClientRect().top), s)
export const boxes = (t) => t.page.evaluate(() => { const c = document.getElementById('content'); return [...document.querySelector('#write').children].map((e) => { const r = e.getBoundingClientRect(); return [e.tagName, Math.round(r.top + c.scrollTop), Math.round(r.height)].join(' ') }) })
export const frames = (t) => t.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r)))))
