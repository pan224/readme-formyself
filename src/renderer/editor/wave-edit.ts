/** Puts fields into the text of a timing diagram, which stays as its author has written it, with its comments and its layout. Pure. */
interface Field { key: string; from: number; to: number }
interface Outline { fields: Field[]; /** Behind the last thing that is in it, where the next one goes, and whether a comma is there already. */ last: number; comma: boolean; empty: boolean }

const CLOSES: Record<string, string> = { '{': '}', '[': ']' }
/** Where the next sign is that is neither space nor comment. */
function next(code: string, i: number): number {
  for (;;) {
    while (i < code.length && /\s/.test(code[i])) i++
    if (code.startsWith('//', i)) { const end = code.indexOf('\n', i); i = end < 0 ? code.length : end } else if (code.startsWith('/*', i)) { const end = code.indexOf('*/', i + 2); i = end < 0 ? code.length : end + 2 } else return i
  }
}
/** Behind a value: a text in quotes, everything in brackets, or a word. */
function behind(code: string, i: number): number {
  if (/["']/.test(code[i])) { const quote = code[i++]; while (i < code.length && code[i] !== quote) i += code[i] === '\\' ? 2 : 1; return i + 1 }
  if (code[i] in CLOSES) {
    const end = CLOSES[code[i]]
    for (i = next(code, i + 1); i < code.length && code[i] !== end; i = next(code, i)) i = /[,:}\]]/.test(code[i]) ? i + 1 : behind(code, i)
    return i + 1
  }
  while (i < code.length && !/[\s,:{}[\]"']/.test(code[i]) && !/^\/[/*]/.test(code.slice(i, i + 2))) i++
  return i
}
/** What is directly in an object or a list that begins at `at`. */
function outline(code: string, at: number): Outline {
  const out: Outline = { fields: [], last: at + 1, comma: false, empty: true }
  const end = CLOSES[code[at]]
  for (let i = next(code, at + 1); i < code.length && code[i] !== end; i = next(code, i)) {
    if (code[i] === ',') { out.comma = true; out.last = ++i; continue }
    let key = ''
    let to = behind(code, i)
    if (to <= i) break
    const colon = next(code, to)
    let from = i
    if (end === '}' && code[colon] === ':') { key = code.slice(i, to).replace(/^["']|["']$/g, ''); from = next(code, colon + 1); to = behind(code, from) }
    out.fields.push({ key, from, to })
    Object.assign(out, { last: to, comma: false, empty: false })
    i = to
  }
  return out
}
function put(code: string, { last, comma, empty }: Outline, words: string, before = '\n  '): string {
  // A comment behind the last one on its line belongs to that.
  const own = empty ? '' : /^[ \t]*(?:\/\/[^\n]*|\/\*[^\n]*?\*\/)/.exec(code.slice(last))?.[0] ?? ''
  return `${code.slice(0, last)}${comma || empty ? '' : ','}${own}${/^\s*\/\//.test(own) && before[0] !== '\n' ? '\n  ' : before}${words}${code.slice(last + own.length)}`
}

/** A field beside `signal`, in the place of the one that is there. */
export function setField(code: string, key: string, value: string): string {
  const start = next(code, 0)
  const all = outline(code, start)
  const old = all.fields.find((f) => f.key === key) ?? all.fields.filter((f) => f.key === 'config' && code[f.from] === '{').flatMap((f) => outline(code, f.from).fields).find((f) => f.key === key)
  return old ? code.slice(0, old.from) + value + code.slice(old.to) : put(code, all, `${key}: ${value}`)
}
/** One more in a list beside `signal`, which is made if there is none. */
export function addTo(code: string, key: string, item: string): string {
  const old = outline(code, next(code, 0)).fields.find((f) => f.key === key)
  if (!old || code[old.from] !== '[') return setField(code, key, `[\n    ${item}\n  ]`)
  const list = outline(code, old.from)
  // Below the last one, if each has a line of its own.
  const line = list.fields.length ? /\n([ \t]*)$/.exec(code.slice(0, list.fields.at(-1)!.from))?.[1] : undefined
  return put(code, list, item, line === undefined ? (list.empty ? '' : ' ') : '\n' + line)
}
