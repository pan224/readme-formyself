import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addressKey, mapAddresses } from '../../src/shared/addresses'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir(), getLocale: () => 'zh', on: () => {} }, nativeTheme: {}, shell: {} }))
const { leadingTo, movedLinks, withFiles } = await import('../../src/main/moved')
const { linksIn } = await import('../../src/main/links')

const all = (text: string) => { const out: string[] = []; mapAddresses(text, (a, how) => { out.push(`${how} ${a}`); return null }); return out }

describe('addresses in a text', () => {
  it('are found however they are written', () => {
    expect(all('[a](a.md) ![b](<b c.png> "t") [![x](x.png)](y(1).md#z)\n\n[id]: <d e.md>\n> [二]: e.md "t"\n\n[跨\n行](f.md)')).toEqual(['bare a.md', 'brackets b c.png', 'bare x.png', 'bare y(1).md#z', 'bare f.md', 'brackets d e.md', 'bare e.md'])
    expect(all('<img alt="x > y"\n src=\'a&amp;b.png\' srcset="c.png 1x, d.png 2x"> <a href=e.md>e</a> <video poster="f.png">')).toEqual(['attribute a&b.png', 'attribute c.png', 'attribute d.png', 'attribute e.md', 'attribute f.png'])
  })
  it('are not in code, in notes, or after a backslash', () => {
    expect(all('```\n[a](a.md)\n```\n`[a](a.md)` a\\](a.md) [^1]: a.md\n\n[^1]: a.md\n\n~~~\n<img src="a.png">\n~~~\n')).toEqual([])
  })
  it('are not in formulas, nor in code that is only indented', () => {
    expect(all('设 $x[n](t.md)$ 为 $5 [a](a.md) 和 $6 元\n式 $$\ny[k](t.md)\n$$ 后 [b](b.md)\n\n$$\nz[k](t.md)\n\nz[k](t.md)\n$$\n\n[c](c.md)\n\n    [x](t.md)\n\n    [x](t.md)\n\n1. 项\n\n    [d](d.md)\n\n[^1]: 注\n\n    [e](e.md)\n\n文\n    [f](f.md)\n')).toEqual(['bare a.md', 'bare b.md', 'bare c.md', 'bare d.md', 'bare e.md', 'bare f.md'])
    // What does not end is no formula, and code in a text or a comment opens no block.
    expect(all('```js``` 是写法 [a](a.md)\n\n<!--\n```\n-->\n\n$$ 没有结束\n\n[b](b.md) 价 $$ 也没有\n\n[c](c.md)\n')).toEqual(['bare a.md', 'bare b.md', 'bare c.md'])
  })
  it('change in a tag without the words beside them', () => {
    expect(mapAddresses('<img alt="`make` 的输出" src="a.svg" title="见 `README`"> <img src=\'a.svg\' srcset="b.svg  2x,a.svg">', (a) => a.replace('a.', 'c '))).toBe('<img alt="`make` 的输出" src="c svg" title="见 `README`"> <img src=\'c svg\' srcset="b.svg  2x, c svg">')
  })
  it('are found in the first line of a timing diagram', () => {
    const text = '```wavedrom\n// asset/a/other/t b%.vcd，从 5 ns 起\n{}\n```\n> - ~~~ wavedrom\n>   // t.ila, from 3 ns\n>   // t.ila, from 3 ns\n\n```js\n// x.vcd，从 5 ns 起\n```\n'
    expect(all(text)).toEqual(['bare asset/a/other/t b%25.vcd', 'bare t.ila'])
    expect(mapAddresses(text, (a) => a.replace('asset/a', 'asset/b%20c').replace('t.ila', 'u.ila'))).toBe(text.replace('asset/a', 'asset/b c').replace('t.ila', 'u.ila'))
  })
  it('lead to files that are elsewhere now', () => {
    const at = (name: string) => join('D:\\n', name)
    const moves = [['asset/甲', 'asset/乙 1'], ['asset/甲/image/a (1).png', 'asset/乙 1/image/a (1).png'], ['asset/甲/other/t.vcd', 'asset/乙 1/other/t.vcd'], ['image_md/x.png', 'asset/乙 1/image/x-1.png']].map(([from, to]) => ({ from: at(from), to: at(to) }))
    expect(withFiles('![](./asset/%E7%94%B2/image/a%20%281%29.png "t") <img src="ASSET/甲/image/a (1).png"> [夹](asset/甲) ![](asset/甲/image/没有.png) ![](https://a.b/asset/甲/image/a%20%281%29.png) ![](<image_md/x.png>)\n\n```wavedrom\n// asset/甲/other/t.vcd，从 5 ns 起\n```\n', at('甲.md'), moves))
      .toBe('![](./asset/%E4%B9%99%201/image/a%20%281%29.png "t") <img src="asset/乙%201/image/a (1).png"> [夹](asset/乙%201) ![](asset/甲/image/没有.png) ![](https://a.b/asset/甲/image/a%20%281%29.png) ![](<asset/乙 1/image/x-1.png>)\n\n```wavedrom\n// asset/乙 1/other/t.vcd，从 5 ns 起\n```\n')
  })
  it('change without anything else', () => {
    const text = '\uFEFF[a](a.md  "题 a.md")\r\na.md `a.md`\n<img  src=a.png data-x=\'a.png\' >\r\n[r]:   a.md\n'
    expect(mapAddresses(text, (a) => a.replace('a.', 'b&c.'))).toBe('\uFEFF[a](b&c.md  "题 a.md")\r\na.md `a.md`\n<img  src="b&amp;c.png" data-x=\'a.png\' >\r\n[r]:   b&c.md\n')
    expect(mapAddresses(text, () => null)).toBe(text)
    expect(mapAddresses(text, (a) => a)).toBe(text)
  })
  it('do not take long with strange text', () => {
    const began = performance.now()
    all('['.repeat(20_000) + '](' + '[a'.repeat(20_000) + '\n' + '`'.repeat(9_999) + '](' + '('.repeat(20_000) + '\n' + '<a '.repeat(20_000) + 'href](' + '\n[x](' + 'a'.repeat(100_000) + '\n' + '<img src="'.repeat(5000))
    expect(performance.now() - began).toBeLessThan(1500)
  })
})

describe('after something was moved', () => {
  let root: string
  const at = (name: string) => join(root, name)
  const put = (name: string, text: string | Buffer) => { mkdirSync(dirname(at(name)), { recursive: true }); writeFileSync(at(name), text) }
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'cinnabar-moved-')) })
  afterEach(() => { rmSync(root, { recursive: true, force: true }) })
  /** Moves it, and gives the documents that change with their new text. */
  const move = async (from: string, to: string) => {
    mkdirSync(dirname(at(to)), { recursive: true })
    renameSync(at(from), at(to))
    const out: Record<string, string> = {}
    for (const { path, addresses } of await movedLinks({ from: at(from), to: at(to) }, root)) {
      out[path.slice(root.length + 1).replaceAll('\\', '/')] = mapAddresses(readFileSync(path, 'utf8'), (a, how) => addresses[addressKey(a, how)])
    }
    return out
  }

  it('links to a document follow it, each written as before', async () => {
    put('甲.md', '[自己](甲.md#一) [乙](乙.md)')
    put('乙.md', '[1](甲.md) [2](./甲.md#%E4%B8%80) [3](甲) [4](<甲.md> "题") [5](%E7%94%B2.md) [6](乙.md)\n\n[7]: 甲.md\n\n<a href="甲.md">8</a> `[9](甲.md)`')
    put('深/丙.md', '[1](../甲.md) [2](..\\甲.md) [3](../深/丙.md) [4](甲.md)')
    put('丁.md', '甲.md 没有链接')
    const now = await move('甲.md', '新 (1).md')
    expect(now).toEqual({
      '新 (1).md': '[自己](新%20%281%29.md#一) [乙](乙.md)',
      '乙.md': '[1](新%20%281%29.md) [2](./新%20%281%29.md#%E4%B8%80) [3](新%20%281%29) [4](<新 (1).md> "题") [5](%E6%96%B0%20%281%29.md) [6](乙.md)\n\n[7]: 新%20%281%29.md\n\n<a href="新%20%281%29.md">8</a> `[9](甲.md)`',
      '深/丙.md': '[1](../新%20%281%29.md) [2](..\\新%20%281%29.md) [3](../深/丙.md) [4](甲.md)'
    })
    // And they lead there.
    expect(linksIn(now['乙.md'], root).filter((x) => x.to === at('新 (1).md').toLowerCase()).length).toBe(7)
  })
  it('the folder in the front matter is found from where the document is now, and nothing below it is taken for an address', async () => {
    const text = (root: string) => `---\ntitle: 甲.md\ntypora-root-url: ${root}\n---\n\n![](/img/a.svg) typora-root-url: ../静态\n`
    put('稿/甲.md', text('"../静态"'))
    put('静态/img/a.svg', '')
    expect(await move('稿/甲.md', '归档/深/甲.md')).toEqual({ '归档/深/甲.md': text('"../../静态"') })
    // The folder itself has another name.
    put('归档/深/甲.md', text('"../../静态"'))
    expect(await move('静态', '图库')).toEqual({ '归档/深/甲.md': text('"../../图库"') })
  })
  it('all who show a file are known, however they write it', async () => {
    put('图/a b.svg', '')
    put('一.md', '![](图/a%20b.svg)')
    put('深/二.md', '<img src="../图/a b.svg">')
    put('三.md', '![](图/b.svg) `![](图/a%20b.svg)` a b.svg')
    put('图/四.md', '[x](<a b.svg>)')
    expect((await leadingTo(at('图/a b.svg'), root)).map((x) => x.slice(root.length + 1).replaceAll('\\', '/')).sort()).toEqual(['一.md', '图/四.md', '深/二.md'])
  })
  it('a document in another folder still leads where it did', async () => {
    put('a.md', '[b](b.md) [c](深/c.md) ![x](图/x%20y.png) ![同](同.png) ![走](a.assets/1.png) [没有](没有.md) [网](https://a.b/c.md) [节](#x) [绝](' + at('b.md').replaceAll('\\', '/') + ')')
    for (const x of ['b.md', '深/c.md', '图/x y.png']) put(x, 'x')
    // One that others use as well was copied, one went along, and one of the same name is another.
    put('同.png', 'same')
    put('深/同.png', 'same')
    put('深/a.assets/1.png', 'x')
    put('深/b.md', '别的一篇')
    expect(await move('a.md', '深/a.md')).toEqual({
      '深/a.md': '[b](../b.md) [c](c.md) ![x](../图/x%20y.png) ![同](同.png) ![走](a.assets/1.png) [没有](没有.md) [网](https://a.b/c.md) [节](#x) [绝](' + at('b.md').replaceAll('\\', '/') + ')'
    })
  })
  it('all in a folder that got another name can be reached, and what is in it goes on as before', async () => {
    put('旧/一.md', '[二](二.md) [外](../外.md) ![图](../旧/图.png)')
    put('旧/二.md', '[一](./一.md)')
    put('旧/图.png', 'x')
    put('外.md', '[一](旧/一.md) ![图](旧/图.png) [夹](旧) [旧的](旧的.md)')
    put('旧的.md', '')
    expect(await move('旧', '新/更深')).toEqual({
      '新/更深/一.md': '[二](二.md) [外](../../外.md) ![图](图.png)',
      '外.md': '[一](新/更深/一.md) ![图](新/更深/图.png) [夹](新/更深) [旧的](旧的.md)'
    })
  })
  it('nothing is changed that led nowhere, or leads there all the same', async () => {
    put('a.md', '[x](b.md)')
    put('b.md', 'x')
    put('c.md', '[x](B.md) [y](b.md/../a.md)')
    expect(await move('b.md', 'B.md')).toEqual({})
    renameSync(at('B.md'), at('d.md'))
    expect(await movedLinks({ from: at('e.md'), to: at('f.md') }, root)).toEqual([])
  })
})
