/**
 * What makes a page look crowded or restless although everything in it is right. Whoever writes without seeing the page
 * does not notice; a reader does at one glance. Only what is plain from the text alone, and hardly ever a matter of taste.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { inlineText, parseInline, type InlineNode, type InlineOptions } from '../renderer/editor/inline'
import { onlyPicture } from '../renderer/editor/picture'
import { remarkOf } from '../renderer/editor/remarks'
import { n } from '../renderer/editor/schema'

/** `at`: position of the text in the document. */
export interface Look { at: number; text: string }

const HAN = /[\u2e80-\u9fff\uff00-\uff60\u3000-\u303f]/g
/** In letters as wide as a Chinese one. */
const width = (s: string): number => { const han = s.match(HAN)?.length ?? 0; return han + (s.length - han) / 2 }
const PICTOGRAPH = /\p{Extended_Pictographic}(?<![\d#*©®™↔-↪▪▫▶◀])/u

const isBlank = (x: PMNode): boolean => x.type === n.paragraph && !x.textContent.trim() || x.type === n.link_def || (x.type === n.html_block || x.type === n.paragraph) && remarkOf(x.textContent) !== null

export function looks(doc: PMNode, opts: InlineOptions): Look[] {
  const out: Look[] = []
  const say = (at: number, text: string) => {
    let node = doc.nodeAt(at)
    while (node && !node.isTextblock && node.firstChild) { node = node.firstChild; at++ }
    out.push({ at: node?.isLeaf ? at : at + 1, text })
  }
  const words = (node: PMNode) => inlineText(node.textContent, parseInline(node.textContent, opts)).trim()
  const isFigure = (x: PMNode) => x.type === n.table || x.type === n.fence && ['mermaid', 'wavedrom'].includes(String(x.attrs.lang).toLowerCase()) || onlyPicture(x, x.type === n.paragraph ? parseInline(x.textContent, opts) : []) !== null

  const paragraph = (node: PMNode, at: number, inItem: boolean) => {
    const raw = node.textContent
    const nodes = parseInline(raw, opts)
    const long = width(inlineText(raw, nodes))
    if (long > 300 && !raw.includes('\n')) say(at, `这一段有 ${Math.round(long)} 个字，在页面上是一整块，按意思分成两三段`)
    const bold: InlineNode[] = []
    const find = (list: InlineNode[]) => { for (const x of list) if (x.type === 'strong') bold.push(x); else find(x.children) }
    find(nodes)
    // What an item or a paragraph begins with is its name.
    const within = bold.filter((x) => raw.slice(0, x.from).trim())
    if (within.length > 3) say(at, `这一${inItem ? '项' : '段'}里有 ${within.length} 处加粗，处处都重就看不出哪里重，留一处`)
    else if (!inItem && bold.length && long > 60 && bold.reduce((sum, x) => sum + width(raw.slice(x.openEnd, x.closeStart)), 0) > long * 0.6) say(at, '几乎整段都加粗了，只加在要紧的那几个字上；整段都要紧就用提示框')
  }

  const table = (node: PMNode, at: number) => {
    const columns = node.firstChild!.childCount
    const widest = new Array<number>(columns).fill(0)
    node.forEach((row) => row.forEach((cell, _o, c) => { widest[c] = Math.max(widest[c], width(words(cell))) }))
    // Many narrow columns of numbers stand well beside each other.
    if (columns > 6 && widest.reduce((sum, x) => sum + Math.min(x, 12) + 1.5, 0) > 75) say(at, `表格有 ${columns} 列，挤在一起每列只剩几个字宽，拆成两张，或者去掉不用比较的列`)
    const most = columns > 2 ? Math.max(...widest) : 0
    if (most > 70) say(at, `表格的格子里有 ${Math.round(most)} 个字的长句，格子里只放短语，道理写到正文里`)
  }

  let depthSaid = false
  const list = (node: PMNode, at: number, depth: number) => {
    if (depth === 4 && !depthSaid) { depthSaid = true; say(at, '列表套到了第四层，读者记不住层次，用小标题分开') }
    node.forEach((item, offset) => item.forEach((x, o) => {
      const p = at + 1 + offset + 1 + o
      if (x.type === n.bullet_list || x.type === n.ordered_list) list(x, p, depth + 1)
      else if (x.type === n.paragraph) paragraph(x, p, true)
      else if (x.type === n.table) table(x, p)
    }))
  }

  const blocks: { node: PMNode; at: number }[] = []
  doc.forEach((node, at) => { if (!isBlank(node)) blocks.push({ node, at }) })
  let run = 0
  const rules: number[] = []
  blocks.forEach(({ node, at }, i) => {
    const next = blocks[i + 1]?.node
    if (node.type === n.paragraph) paragraph(node, at, false)
    else if (node.type === n.table) table(node, at)
    else if (node.type === n.bullet_list || node.type === n.ordered_list) list(node, at, 1)
    else if (node.type === n.heading) {
      const title = words(node)
      if (width(title) > 30) say(at, `标题有 ${Math.round(width(title))} 个字，大纲里放不下，标题只说这一节讲什么`)
      if (PICTOGRAPH.test(title)) say(at, '标题里的表情符号去掉，大纲、目录和导出的文件里都会带着它')
    } else if (node.type === n.hr && next?.type === n.heading) rules.push(at)
    run = isFigure(node) ? run + 1 : 0
    if (run === 3) say(at, '图表一张接一张，中间没有文字，每张前面写一句要看什么')
  })
  if (rules.length > 1) say(rules[0], `有 ${rules.length} 条分隔线后面紧跟着标题，标题自己已经分开了，去掉分隔线`)

  // The document as a whole.
  const first = blocks.findIndex(({ node }) => node.type === n.heading && node.attrs.level === 1)
  const opening = blocks.slice(first + 1).find(({ node }) => node.type !== n.toc)
  const heads = blocks.filter(({ node }) => node.type === n.heading)
  if (first >= 0 && opening?.node.type === n.heading && heads.length > 3) say(opening.at, '题目下面直接就是章节，先写一两句：这份文档讲什么，结论是什么')
  if (heads.length > 9 && !blocks.some(({ node }) => node.type === n.toc) && width(doc.textContent) > 6000) say(blocks[Math.max(first, 0)].at, '这份文档很长，在题目下面单独写一行 [toc]，读者先看到目录')
  return out
}
