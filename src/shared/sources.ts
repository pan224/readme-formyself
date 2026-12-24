/** Addresses of pictures and media in HTML that is still text: `src`, `poster` and all those in a `srcset`. */

/** What stands between the name of a tag and its `>`. */
export const TAG_REST = `(?:"[^"]*"|'[^']*'|[^'">])*`
const TAG = new RegExp(`<(?:img|video|audio|source)\\b${TAG_REST}>`, 'gi')
const ATTRIBUTE = /(\s)([\w:-]+)(\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g

/** `a.png 1x, b.png 2x` with other addresses, read as browsers do: each goes on to the next blank and may have commas in it. */
export function mapSrcset(value: string, next: (address: string) => string): string {
  const out: string[] = []
  for (let rest = value.replace(/^[\s,]+/, ''); rest; rest = rest.replace(/^[\s,]+/, '')) {
    const [run] = /^\S+/.exec(rest)!
    rest = rest.slice(run.length)
    const address = run.replace(/,+$/, '')
    // Its width or density. A comma right behind the address says that there is none.
    const how = address === run ? /^[^,]*/.exec(rest)![0] : ''
    rest = rest.slice(how.length)
    const put = next(address)
    if (put) out.push(put + how.trimEnd())
  }
  return out.join(', ')
}

/** Changes the addresses. They are given and taken as they stand in the attribute, with its entities. */
export const mapSources = (html: string, next: (address: string) => string): string =>
  html.replace(TAG, (tag) => tag.replace(ATTRIBUTE, (all, space, name, is, a, b, c) =>
    (/^(?:src|poster|srcset)$/i.test(name) ? `${space}${name}${is}"${/t$/i.test(name) ? mapSrcset(a ?? b ?? c, next) : next(a ?? b ?? c)}"` : all)))
