import { describe, expect, it } from 'vitest'
import { collectHeadings } from '../../src/renderer/editor/headings'
import { parseMarkdown } from '../../src/renderer/editor/parse'
import { findCommands, findFiles, findHeadings } from '../../src/renderer/ui/quickopen'
import { headingFor, outlineOf } from '../../src/shared/outline'

const heads = (text: string) => outlineOf(text).headings.map((x) => `${x.line} ${x.level} ${x.text} #${x.id}`)

describe('headings read line by line', () => {
  it('are found however they are written', () => {
    expect(heads('# 一\n\n文字\n## 二 **粗** `码` ##\n\n三\n---\n四\n===\n> ### 引\n')).toEqual(['0 1 一 #一', '3 2 二 粗 码 #二-粗-码', '5 2 三 #三', '7 1 四 #四', '9 3 引 #引'])
    expect(heads('# 同\r\n# 同\r\n# [链接](a.md)和其他\r\n')).toEqual(['0 1 同 #同', '1 1 同 #同-1', '2 1 链接和其他 #链接和其他'])
  })
  it('are not in code, in the front matter, or a rule', () => {
    expect(heads('---\n# 注\ntitle: 名\n---\n\n```\n# 码\n```\n\n文\n\n---\n- 项\n---\n#没有空格\n####### 七\n# 真的')).toEqual(['16 1 真的 #真的'])
  })
  it('have the names that the editor gives them', () => {
    const text = '# 1. 概述：开始\n\n## A&B (二)\n\n## A&B (二)\n\n### `x_1` 与 *y*\n\n标题\n---\n\n> ## 引用里的\n\n# 结尾 #\n'
    expect(outlineOf(text).headings.map((x) => [x.level, x.id])).toEqual(collectHeadings(parseMarkdown(text).doc, { math: true, sub: false, sup: false, highlight: false, refs: new Map() }).map((x) => [x.level, x.id]))
  })
  it('are found by the names that other programs give them', () => {
    const { headings } = outlineOf('# 4. Step 1：AGC — 自动增益\n## A & B\n## A & B\n## C++ 与 100%\n')
    const to = (address: string) => headingFor(headings, address)?.id
    expect(['4-step-1agc--自动增益', '4-Step-1AGC-%E8%87%AA%E5%8A%A8%E5%A2%9E%E7%9B%8A', 'a--b', 'a--b-1', 'A%20&%20B', 'c-与-100', 'C++ 与 100%'].map(to)).toEqual(['4-step-1agc-自动增益', '4-step-1agc-自动增益', 'a-b', 'a-b-1', 'a-b', 'c-与-100', 'c-与-100'])
    expect(['', '-', 'a', '没有'].map(to)).toEqual([undefined, undefined, undefined, undefined])
  })
  it('give the document its title, unless the front matter does', () => {
    expect(outlineOf('前言\n\n## 甲 *乙*\n# 丙').title).toBe('甲 乙')
    expect(outlineOf('---\ntags: [a]\ntitle: "《丁》：上"\n---\n# 甲').title).toBe('《丁》：上')
    expect(outlineOf('---\n\n文字\n').title).toBe('')
    expect(outlineOf('').title).toBe('')
  })
  it('do not take long with strange text', () => {
    const began = performance.now()
    outlineOf('---\n' + 'a\n'.repeat(50_000) + '# ' + '# '.repeat(20_000) + 'x\n' + '['.repeat(20_000) + '\n# ' + '[a]('.repeat(10_000) + '\n' + '> '.repeat(20_000))
    expect(performance.now() - began).toBeLessThan(1500)
  })
})

describe('quick open', () => {
  const files = ['C:\\n\\2024-03.md', 'C:\\n\\readme.md', 'C:\\n\\标定\\a.md', 'C:\\n\\标定流程.md']
  const titles = new Map([['c:\\n\\2024-03.md', '三月的标定记录'], ['c:\\n\\readme.md', '说明']])
  it('finds documents by name first, then by title, then by folder', () => {
    expect(findFiles(files, titles, '标定')).toEqual(['C:\\n\\标定流程.md', 'C:\\n\\2024-03.md', 'C:\\n\\标定\\a.md'])
    expect(findFiles(files, titles, '说明')).toEqual(['C:\\n\\readme.md'])
    expect(findFiles(files, new Map(), '')).toEqual(files)
  })
  it('finds headings by all words asked for', () => {
    const list = [{ level: 3, text: '误差来源' }, { level: 2, text: '3.2 误差' }, { level: 2, text: '关于误差的来源' }, { level: 1, text: '附录' }]
    expect(findHeadings(list, '误差').map((x) => x.text)).toEqual(['3.2 误差', '误差来源', '关于误差的来源'])
    expect(findHeadings(list, '误差 来源').map((x) => x.text)).toEqual(['关于误差的来源', '误差来源'])
    expect(findHeadings(list, '')).toBe(list)
  })
  it('finds commands by name or by menu', () => {
    const c = (menu: string, label: string) => ({ menu, label, key: '', checked: false, path: [] })
    const list = [c('格式', '加粗'), c('主题 › 白天的主题', '竹青'), c('主题', '黑夜')]
    expect(findCommands(list, '加粗').map((x) => x.label)).toEqual(['加粗'])
    expect(findCommands(list, '主题').map((x) => x.label)).toEqual(['黑夜', '竹青'])
  })
})
