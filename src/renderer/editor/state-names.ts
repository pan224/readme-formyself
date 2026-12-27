/** Reads the names of states out of a piece of Verilog, SystemVerilog or VHDL, or a plain list, for the import of waveforms. Pure. */

export interface StateNames {
  /** By the value in decimal. */
  names: Map<string, string>
  /** How many bits a state has, if the text says so. */
  width: number | null
  /** Names that have the value of another one, and are not used. */
  double: [name: string, other: string][]
}
type Value = { value: bigint; width: number | null }

const BASES: Record<string, string> = { b: '0b', o: '0o', h: '0x', x: '0x' }
/** A number as these languages write it. `known` has the names of before, as in `READ = IDLE + 1`. */
function valueOf(text: string, known: ReadonlyMap<string, Value>): Value | null {
  const t = text.trim().replace(/^\((.*)\)$/, '$1').replace(/(?<=[\da-f])_(?=[\da-f])/gi, '').trim()
  const big = (s: string) => { try { return BigInt(s) } catch { return null } }
  const as = (value: bigint | null, width: number | null) => (value === null ? null : { value, width })
  let m = /^(\d+)?\s*'\s*s?([bodh])\s*([\da-f]+)$/i.exec(t)
  if (m) return as(big((BASES[m[2].toLowerCase()] ?? '') + m[3]), m[1] ? Number(m[1]) : null)
  m = /^([box]?)"([\da-f]+)"$/i.exec(t)
  if (m) { const base = m[1].toLowerCase() || 'b'; return as(big(BASES[base] + m[2]), m[2].length * { b: 1, o: 3, x: 4 }[base]!) }
  m = /^(2|8|16)#([\da-f]+)#$/i.exec(t)
  if (m) return as(big({ 2: '0b', 8: '0o', 16: '0x' }[m[1]] + m[2]), null)
  if (/^(?:\d+|0x[\da-f]+)$/i.test(t)) return as(big(t), null)
  m = /^(.+?)\s*(\+|<<)\s*(.+)$/.exec(t)
  if (m) {
    const [a, b] = [valueOf(m[1], known), valueOf(m[3], known)]
    return a && b && b.value < 256n ? { value: m[2] === '+' ? a.value + b.value : a.value << b.value, width: a.width } : null
  }
  return known.get(t) ?? null
}
/** Up to a bracket that closes what has begun before: the list of parameters of a module. */
function inside(text: string): string {
  let open = 0
  for (let i = 0; i < text.length; i++) if (text[i] === '(') open++; else if (text[i] === ')' && --open < 0) return text.slice(0, i)
  return text
}
const widthOf = (range: string | undefined): number | null => { const m = /[[(]\s*(\d+)\s*(?::|downto)\s*0\s*[\])]/i.exec(range ?? ''); return m ? Number(m[1]) + 1 : null }

/** Null if there is no name in it. */
export function readStates(text: string): StateNames | null {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(?:\/\/|--).*/g, '')
  const known = new Map<string, Value>()
  /** What belongs together, as it is declared together. */
  const groups: [string, Value][][] = []
  let rest = code
  const take = (form: RegExp, read: (m: RegExpExecArray) => [string, Value | null][]) => {
    rest = rest.replace(form, (...a) => {
      const found = read(a as unknown as RegExpExecArray).filter((x): x is [string, Value] => x[1] !== null)
      for (const [name, value] of found) known.set(name, value)
      if (found.length) groups.push(found)
      return found.length ? '\n' : a[0] as string
    })
  }
  /** The members of an enumeration count on from the one before. */
  const members = (list: string, width: number | null): [string, Value | null][] => {
    let last = -1n
    return list.split(',').flatMap((part): [string, Value | null][] => {
      const m = /^\s*(\w+)\s*(?:=\s*([\s\S]+?))?\s*$/.exec(part)
      if (!m) return []
      const own = m[2] === undefined ? { value: last + 1n, width } : valueOf(m[2], known)
      if (own) { last = own.value; known.set(m[1], own) }
      return [[m[1], own && { value: own.value, width: width ?? own.width }]]
    })
  }
  take(/\benum\b([^{;]*)\{([^}]*)\}/gi, (m) => members(m[2], widthOf(m[1])))
  take(/\btype\s+\w+\s+is\s*\(([^)]*)\)/gi, (m) => members(m[1], null))
  // One after the other they are the states of one machine.
  const lines: [string, Value][] = []
  const single = (form: RegExp, name: number, value: number, width?: number) => {
    rest = rest.replace(form, (...a) => {
      const own = valueOf(String(a[value]), known)
      if (!own || typeof a[name] !== 'string') return a[0] as string
      const v = { value: own.value, width: (width === undefined ? null : widthOf(a[width] as string | undefined)) ?? own.width }
      known.set(a[name], v)
      lines.push([a[name], v])
      return '\n'
    })
  }
  single(/^[ \t]*`define[ \t]+(\w+)[ \t]+(.+)$/gm, 1, 2)
  single(/\bconstant\s+(\w+)\s*:\s*[\w ]+?(\([^)]*\))?\s*:=\s*([^;]+);?/gi, 1, 3, 2)
  take(/\b(?:localparam|parameter)\b\s*([^=;]*?)(\w+\s*=[^;]*)(?:;|$)/gi, (m) => {
    const width = widthOf(m[1])
    return m[2].split(',').map((part): [string, Value | null] => {
      const at = /^\s*(?:(?:localparam|parameter)\b[^=]*?)?(\w+)\s*=\s*([\s\S]+?)\s*$/.exec(part)
      const own = at && valueOf(inside(at[2]), known)
      if (own) known.set(at![1], own)
      return [at?.[1] ?? '', own && { value: own.value, width: width ?? own.width }]
    })
  })
  // `IDLE = 0, READ = 1`, or a line for each: `0: IDLE`.
  if (!groups.length && !lines.length) {
    single(/(?:^|[,;{\n])\s*([A-Za-z]\w*)\s*(?:=|:)\s*([^,;}\n]+)/g, 1, 2)
    single(/(?:^|[,;{\n])\s*((?:\d+)?'[bodh][\da-f_]+|0x[\da-f]+|\d+)\s*(?:=|:|\s)\s*([A-Za-z]\w*)/gi, 2, 1)
  }
  if (lines.length) groups.push(lines)
  // Something like `WIDTH = 8` beside them is no state: those of which there are most go first.
  const names = new Map<string, string>()
  const double: [string, string][] = []
  for (const group of groups.sort((a, b) => b.length - a.length)) for (const [name, { value }] of group) {
    const other = names.get(String(value))
    if (other === undefined) names.set(String(value), name)
    else if (other !== name) double.push([name, other])
  }
  const widths = new Set(groups[0]?.map(([, v]) => v.width))
  return names.size ? { names, width: widths.size === 1 ? [...widths][0] : null, double } : null
}

const LIKE = /state|fsm|(?:^|_)(?:[cnp]s|st|cur|nxt|next)(?:_|\[|$)/i
export const calledState = (name: string): boolean => LIKE.test(name)
/** Which of these signals the names are meant for: those that are called like a state, or else the only ones that could be. */
export function statesOf<T extends { name: string; width: number; real?: boolean }>(signals: T[], { names, width }: StateNames): T[] {
  const most = [...names.keys()].reduce((a, b) => (BigInt(b) > a ? BigInt(b) : a), 0n)
  const able = signals.filter((s) => s.width > 1 && !s.real && most < 1n << BigInt(s.width))
  const called = able.filter((s) => calledState(s.name))
  if (called.length) return called
  const wide = able.filter((s) => s.width === width)
  return wide.length ? wide.length === 1 ? wide : [] : able.length === 1 ? able : []
}
