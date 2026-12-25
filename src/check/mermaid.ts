/**
 * What Mermaid would refuse, for the slips that come up again and again. Mermaid itself is too big to be carried along;
 * the rules here were compared with what it says to thousands of made-up diagrams.
 */
export interface Slip { at: number; text: string }

/** Openings of the shapes, longest first, with what closes them. */
const SHAPES: [string, string[]][] = [['(((', [')))']], ['((', ['))']], ['([', ['])']], ['[(', [')]']], ['[[', [']]']], ['{{', ['}}']], ['[/', ['/]', '\\]']], ['[\\', ['\\]', '/]']], ['[', [']']], ['(', [')']], ['{', ['}']], ['>', [']']]]
const PLAIN = /^\s*(?:%%|style\s|classDef\s|class\s|click\s|linkStyle\s|direction\s|acc(?:Title|Descr))/

/** How a label ends that stands behind `from`: the place behind it, or what is wrong with it. */
function label(line: string, from: number, ends: string[]): number | string {
  let i = from
  while (line[i] === ' ') i++
  if (ends.some((e) => line.startsWith(e, from))) return ''
  if (line[i] === '"') {
    const to = line.indexOf('"', i + 1)
    if (to < 0) return line.slice(from)
    i = to + 1
    while (line[i] === ' ') i++
    const end = ends.find((e) => line.startsWith(e, i))
    return end ? i + end.length : line.slice(from, i)
  }
  const minus = line[i] === '-' && line[from - 1] === '(' && line[from - 2] !== '['
  // Between slanted sides these two are letters like others.
  const stops = /[/\\]/.test(ends[0]) ? /[()[\]{}]/ : /[()[\]{}|"]/
  for (i = from; i < line.length && !minus; i++) {
    const end = ends.find((e) => line.startsWith(e, i))
    if (end) return i + end.length
    if (stops.test(line[i])) break
  }
  // Up to where its author will have meant it to end.
  const last = Math.max(...ends.map((e) => line.lastIndexOf(e)))
  const next = Math.min(...ends.map((e) => line.search(new RegExp(e.replace(/[^\w]/g, '\\$&') + '\\s*(?:$|[-=&;]|:::)'))).filter((x) => x > i))
  return line.slice(from, Number.isFinite(next) ? next : last > i ? last : undefined)
}

function flow(line: string, open: number): { slip?: Slip; open: number } {
  const said = (at: number, text: string) => ({ slip: { at, text }, open })
  if (/^\s*end\s*;?\s*$/.test(line)) return open ? { open: open - 1 } : said(line.indexOf('end'), '多了一个 end，或者前面的 subgraph 没有写')
  const group = /^\s*subgraph\s+/.exec(line)
  if (group) {
    open++
    const rest = line.slice(group[0].length).trim()
    const [, name, title] = /^("[^"]*"|[^[\]"]*?)\s*(\[.*\])?$/.exec(rest) ?? [undefined, rest, undefined]
    if (title && typeof label(title, 1, [']']) === 'string') return said(group[0].length, `子图标题里有括号，要加引号：["${title.slice(1, -1).replaceAll('"', '')}"]`)
    if (!name.startsWith('"') && /[(){}|<>（）【】《》“”、，。；：！？]/.test(name)) return said(group[0].length, `子图标题里有括号或标点，要写成 subgraph 名字 ["${name}"]`)
    return { open }
  }
  // The words of an arrow may be anything.
  const on = line.replace(/(--|==|-\.)(\s+[^-=>\s].*?)(?=-->|---|--[xo]\b|==>|===|\.->|\.-)/g, (_m, a, b) => a + ' '.repeat(b.length))
  for (let i = 0; i < on.length; i++) {
    if (on[i] === '"') { const to = on.indexOf('"', i + 1); if (to < 0) return { open }; i = to; continue }
    if (on[i] === '|') {
      const end = label(on, i + 1, ['|'])
      if (typeof end === 'string') return said(i, `箭头上的文字里有括号，要加引号：|"${end.replaceAll('"', '')}"|`)
      i = end - 1
      continue
    }
    const before = on[i - 1] ?? ' '
    if (/^end\b/.test(on.slice(i)) && /[\s>&|;-]/.test(before) && /^end\s*(?:$|[[({>&;]|--|==|-\.)/.test(on.slice(i))) return said(i, 'end 是 Mermaid 的关键字，节点要换个名字，比如 End')
    if (!/[\p{L}\p{N}_]/u.test(before)) continue
    const shape = SHAPES.find(([x]) => on.startsWith(x, i))
    if (!shape) continue
    const [sign, ends] = shape
    const end = label(on, i + sign.length, ends)
    if (end === '') return said(i, '节点的方括号里是空的，写上文字，或者只写名字')
    if (typeof end === 'string') return said(i, `节点文字里有括号、竖线或引号，整段要加引号：${sign}"${end.trim().replaceAll('"', "'")}"${ends[0]}`)
    i = end - 1
  }
  return { open }
}

/** The first slip in a diagram: Mermaid draws nothing at all then. */
export function slipIn(src: string): Slip | null {
  const head = /^\s*---\n[^]*?\n---\s*\n/.exec(src)?.[0].length ?? 0
  let at = head
  let kind = ''
  let open = 0
  for (const line of src.slice(head).split('\n')) {
    if (line.trim() && !PLAIN.test(line)) {
      if (!kind) kind = /^\s*(graph|flowchart|sequenceDiagram)\b/.exec(line)?.[1] ?? 'other'
      else if (kind === 'sequenceDiagram') {
        const rest = /(?<!#\w{1,8});\s*([\p{L}\p{N}].*)$/u.exec(line)
        if (rest && !/--?(?:>>?|[x)])|^(?:participant|actor|note|loop|alt|else|opt|par|and|end|activate|deactivate|create|destroy|rect|critical|break|box|autonumber)\b/i.test(rest[1])) return { at: at + rest.index, text: '分号会把这句话断开，换成全角的 ；' }
      } else if (kind !== 'other') {
        const r = flow(line, open)
        if (r.slip) return { at: at + r.slip.at, text: r.slip.text }
        open = r.open
      }
    }
    at += line.length + 1
  }
  return null
}
