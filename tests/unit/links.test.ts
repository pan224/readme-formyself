import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir(), getLocale: () => 'zh', on: () => {} }, nativeTheme: {}, shell: {} }))
const { linksIn, linksTo, targetsOf } = await import('../../src/main/links')
const { chaptersOf, outlineOf } = await import('../../src/shared/outline')
const { linkAddress, movedAddress, relativePath } = await import('../../src/renderer/editor/paths')
const { parseInline } = await import('../../src/renderer/editor/inline')
const { rank } = await import('../../src/renderer/ui/suggest')

const found = (text: string) => linksIn(text, 'C:\\笔记\\甲').map((x) => [x.line, x.to.replace('c:\\笔记\\', ''), `${x.text.slice(0, x.start)}[${x.text.slice(x.start, x.end)}]${x.text.slice(x.end)}`])

describe('an address in another document', () => {
  it('leads to the same place', () => {
    const at = (a: string, to: string | null = 'D:\\笔记\\乙\\二.md') => movedAddress(a, 'D:\\笔记\\甲\\一.md', to)
    expect(at('图/a%20b.png')).toBe('../甲/图/a%20b.png')
    expect(at('三.md#节 一')).toBe('../甲/三.md#节 一')
    // It goes the long way round already.
    expect(at('../乙/丙.md')).toBeNull()
    expect(at("it's (1).md?x")).toBe('../甲/it%27s%20%281%29.md?x')
    // On another drive, and in a document without a place.
    expect(at('图.png', 'E:\\二.md')).toBe('D:/笔记/甲/图.png')
    expect(at('./图.png', null)).toBe('D:/笔记/甲/图.png')
    for (const same of ['https://a.b/c', 'mailto:a@b.c', '#节', 'C:/x.md', '/x.md', 'data:x', '']) expect(at(same), same).toBeNull()
    expect(at('图.png', 'd:\\笔记\\甲\\三.md')).toBeNull()
  })
})

describe('links in a text', () => {
  it('are found however they are written', () => {
    expect(found('看[乙](乙.md)吧')).toEqual([[0, '甲\\乙.md', '看[乙]吧']])
    expect(found('- [ ] 先读 **[乙 丙](../%E4%B9%99%20b.md#三 "题")** 再说')).toEqual([[0, '乙 b.md', '先读 [乙 丙] 再说']])
    expect(found('[a](<../b c.md>) 和 [c](D:/x/c.md)、[e](e)')).toEqual([[0, 'b c.md', '[a] 和 c、e'], [0, 'd:\\x\\c.md', 'a 和 [c]、e'], [0, '甲\\e.md', 'a 和 c、[e]']])
    expect(found('一\n\n[id]: 乙.md "题"\n<a href="乙.md">这里</a>也有')).toEqual([[2, '甲\\乙.md', '[id]'], [3, '甲\\乙.md', '[这里]也有']])
    expect(found('[带[括号]的](a(1).md)')).toEqual([[0, '甲\\a(1).md', '[带[括号]的]']])
  })
  it('are not in code, on the web, or to other files', () => {
    expect(found('```\n[a](a.md)\n```\n`[a](a.md)` [x](https://a.b/c.md) [y](#z) [z](z.pdf) \\[a](a.md) [m](mailto:a@b.md)')).toEqual([])
    expect(found('````\n```\n[a](a.md)\n````\n[b](b.md)').length).toBe(1)
    expect(found('- ```js\n  [a](a.md)\n  ```\n- [b](b.md)').length).toBe(1)
  })
  it('are noted as they are written, with the part they lead to', () => {
    expect(linksIn('`x` 看[`乙`](<乙 b.md#第二节>)，<a href="乙.md#z">这里</a>', 'C:\\').map((x) => [x.at, x.source, x.heading])).toEqual([[5, '[`乙`](<乙 b.md#第二节>)', '第二节'], [25, '<a href="乙.md#z">', 'z']])
    expect(linksIn('[id]: 乙.md "题"', 'C:\\').map((x) => [x.source, x.heading])).toEqual([['[id]: 乙.md', '']])
  })
  it('stand below headings', () => {
    const { headings } = outlineOf('零\n\n# 一\n\n### 深\n\n## 二\n\n字\n\n# 三\n')
    expect([0, 2, 3, 4, 8, 11].map((line) => chaptersOf(headings, headings.findLastIndex((x) => x.line <= line)).join('/'))).toEqual(['', '一', '一', '一/深', '一/二', '三'])
  })
  it('do not take long with strange text', () => {
    const began = performance.now()
    linksIn('['.repeat(20_000) + '](' + '[a'.repeat(20_000) + '\n' + '`'.repeat(9_999) + '](' + '('.repeat(20_000) + '\n' + '<a '.repeat(20_000) + 'href](', 'C:\\')
    expect(performance.now() - began).toBeLessThan(1500)
  })
})

describe('the documents that link to one', () => {
  let root: string
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'cinnabar-links-')) })
  afterEach(() => { rmSync(root, { recursive: true, force: true }) })
  it('are found in all folders, and again after a change', async () => {
    const put = (name: string, text: string) => { mkdirSync(join(root, name, '..'), { recursive: true }); writeFileSync(join(root, name), text) }
    put('a.md', '[自己](a.md)')
    put('b.md', '一\n[甲](A.md) 和 [甲](a.md)')
    put('sub/c.md', '[甲](../a.md)')
    put('sub/d.md', '[别的](a.md)')
    const names = async () => (await linksTo(join(root, 'a.md'), root, new AbortController().signal)).map((x) => `${x.path.slice(root.length + 1)}:${x.line}`)
    expect(await names()).toEqual(['b.md:1', 'b.md:1', 'sub\\c.md:0'])
    put('b.md', '没有了')
    utimesSync(join(root, 'b.md'), 1e9, 1e9)
    expect(await names()).toEqual(['sub\\c.md:0'])
  })
  it('are all found, however many there are', async () => {
    for (let i = 0; i < 700; i++) writeFileSync(join(root, `${i}.md`), '见[总目录](总.md)。\n')
    expect((await linksTo(join(root, '总.md'), root, new AbortController().signal)).length).toBe(700)
  })
})

describe('where the links of a document lead', () => {
  it('is told with the heading, and what is not there', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cinnabar-links-'))
    try {
      mkdirSync(join(root, '深'))
      writeFileSync(join(root, '深/B c.md'), '# 题\n\n## 1. 第二节：方法\n')
      const doc = join(root, 'a.md')
      const looked: string[] = []
      const got = await targetsOf(doc, ['深/B%20c.md', '<深/B c>', '深/B c.md#1-第二节方法', '深/B c.md#没有', '深/B c.md#eq-x', '无.md#节', 'a.md', 'x.pdf', 'https://a.b/c.md', '//far/x/y.md#z'], (p) => { looked.push(p); return !p.startsWith('\\\\') })
      const at = (name: string) => join(root, name)
      expect(got).toEqual([
        { path: at('深/B c.md'), there: true, part: '', partLost: false },
        { path: at('深/B c.md'), there: true, part: '', partLost: false },
        { path: at('深/B c.md'), there: true, part: '1. 第二节：方法', partLost: false },
        { path: at('深/B c.md'), there: true, part: '#没有', partLost: true },
        { path: at('深/B c.md'), there: true, part: '#eq-x', partLost: false },
        { path: at('无.md'), there: false, part: '#节', partLost: false },
        null, null, null,
        // Another computer is not even asked.
        { path: '\\\\far\\x\\y.md', there: null, part: '#z', partLost: false }
      ])
    } finally { rmSync(root, { recursive: true, force: true }) }
  })
})

describe('writing a link', () => {
  it('goes the shortest way', () => {
    expect(relativePath('C:\\a\\b', 'C:\\a\\b\\c.md')).toBe('c.md')
    expect(relativePath('C:\\a\\b', 'c:\\A\\x\\c.md')).toBe('..\\x\\c.md')
    expect(relativePath('C:\\a\\b\\c', 'C:\\a\\d.md')).toBe('..\\..\\d.md')
    expect(relativePath('C:\\a', 'C:\\a')).toBe('..\\a')
  })
  it('can be read again as what it was, by this app and in the list of links', () => {
    for (const name of ['甲 乙.md', 'a (1).md', '100% #3?.md', 'a&amp;b.md', "it's_*x*.md", '[草稿].md', '~a~ `b`.md']) {
      const link = `[x](${linkAddress(name)})`
      const [node] = parseInline(link, { math: true, sub: true, sup: true, highlight: true, refs: new Map() })
      expect([node.type, node.to, decodeURIComponent(node.href!)]).toEqual(['link', link.length, name])
      expect(linksIn(link, 'C:\\')[0].to).toBe('c:\\' + name)
    }
  })
  it('is found in the list of links even if somebody has written a percent sign as it is', () => {
    expect(linksIn('[x](100%.md)', 'C:\\').map((x) => x.to)).toEqual(['c:\\100%.md'])
  })
  it('offers the documents that fit, those beside first', () => {
    const files = ['C:\\n\\sub\\计划.md', 'C:\\n\\我.md', 'C:\\n\\10 尾.md', 'C:\\n\\2 头.md', 'C:\\n\\sub\\周计划表.md']
    expect(rank(files, '', 'C:\\n\\我.md').map((p) => p.slice(5))).toEqual(['2 头.md', '10 尾.md', 'sub\\计划.md', 'sub\\周计划表.md'])
    expect(rank(files, '计划', 'C:\\n\\我.md').map((p) => p.slice(5))).toEqual(['sub\\计划.md', 'sub\\周计划表.md'])
    expect(rank(files, 'sub', 'C:\\n\\我.md').length).toBe(2)
    expect(rank(files, '没有', 'C:\\n\\我.md')).toEqual([])
  })
})
