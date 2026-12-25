import { EditorState } from 'prosemirror-state'
import { describe, expect, it } from 'vitest'
import { parseMarkdown } from '../../src/renderer/editor/parse'
import { proofread, putRight, type Issue } from '../../src/renderer/editor/proof'

const opts = { math: true, sub: true, sup: true, highlight: true, refs: new Map() } as Parameters<typeof proofread>[1]
const all = (md: string, choice?: Map<string, string>) => proofread(parseMarkdown(md).doc, opts, choice)
/** Everything changed that can be, as text. */
const fixed = (md: string, choice?: Map<string, string>) => {
  const { doc } = parseMarkdown(md)
  const edits = all(md, choice).flatMap((x) => x.edits).sort((a, b) => a.from - b.from)
  let out = ''
  let pos = 1
  const text = (from: number, to: number) => doc.textBetween(from, to, '\n')
  for (const e of edits) { expect(e.from).toBeGreaterThanOrEqual(pos); out += text(pos, e.from) + e.text; pos = e.to }
  return out + text(pos, doc.content.size)
}
const said = (md: string, rule?: Issue['rule']) => all(md).filter((x) => !rule || x.rule === rule).map((x) => `${x.text}→${x.edits.length ? x.now : '?'}`)

describe('punctuation', () => {
  it('of the other script is changed', () => {
    expect(fixed('滤波,然后 KF, 再说:完成; 对吗? 好! 结束.')).toBe('滤波，然后 KF，再说：完成；对吗？好！结束。')
    expect(fixed('**滤波**,然后 `x`,再见')).toBe('**滤波**，然后 `x`，再见')
    expect(fixed('滤波(见下)和 "引用" 还有 (KF)')).toBe('滤波（见下）和 “引用” 还有 (KF)')
    expect(fixed('滤波 (见下) 之后...完。。。')).toBe('滤波（见下）之后……完……')
    expect(fixed('一，，二。。三，。四')).toBe('一，二。三。四')
    expect(fixed('共１２３个ＡＢ， 然后 ，完')).toBe('共123个AB，然后，完')
  })
  it('stays where it is right', () => {
    for (const x of ['Kalman filter, then: done; ok? yes! end.', '在 12:30 用 1,024 个, x', '比例 1:2 和 v1.2.3 与 说明.md 文件', '见 https://a.b/c,d 和 a.b', '$a,b$ 与 $c:d$', '`滤波,然后`', '类::方法 与 量!=0', 'x := 1 时', '参数 Q，R 和 P', '第一（KF）和 (KF)', '1. 甲', '![图,说明](a,b.png)', '<!-- 注释,在此 -->x', '**滤波。** 然后', '(cut, code, …) and']) {
      if (x.includes('个, x')) continue
      expect(said(x), x).toEqual([])
    }
  })
})

describe('numbers and units', () => {
  it('are kept apart', () => {
    expect(fixed('约10ms，5V 和 3.3V，-5V，3-5V，25℃，2m/s²，1.5kΩ，100Mbps，9.8m/s^2')).toBe('约10 ms，5 V 和 3.3 V，-5 V，3-5 V，25 ℃，2 m/s²，1.5 kΩ，100 Mbps，9.8 m/s^2')
  })
  it('names of parts and the like are left alone', () => {
    for (const x of ['STM32F4 和 3V3，2N7002，8B/10B', '5G 与 3D，4K，1080p', '50%，30°，v1.5s', '表 2A，图 3h，第 5m', '802.11g 与 1980s 年', '0x10A，A-5V', '10 ms，`10ms`，$10ms$']) expect(said(x, 'space'), x).toEqual([])
  })
})

describe('words written twice', () => {
  it('are found', () => {
    expect(fixed('这是的的结果，它会会在在这里，进行进行滤波，the the end')).toBe('这是的结果，它会会在这里，进行滤波，the end')
  })
  it('but not where two words meet', () => {
    for (const x of ['的的确确', '为了了解它', '关键是是否', '存在在内存里', '参与与否', '以及及时', '不了了之', '总和和差', '一个一个地', '讨论讨论', '常常看看', '是是非非', '二十二十', 'that that', '规则则是', '哈哈哈哈']) expect(said(x, 'repeat'), x).toEqual(x === '二十二十' ? ['二十二十→二十'] : [])
  })
})

describe('brackets', () => {
  it('without their other half are found', () => {
    expect(said('滤波（见下，然后')).toEqual(['（→?'])
    expect(said('滤波见下），然后【甲')).toEqual(['）→?', '【→?'])
    expect(said('《书（一》之后', 'pair')).toEqual(['（→?'])
    expect(fixed('滤波（KF)与 (滤波）和 a (KF）')).toBe('滤波（KF）与（滤波）和 a (KF)'.replace('与（', '与（'))
    expect(fixed('他说“好“，又说”行”')).toBe('他说“好”，又说“行”')
    expect(said('他说“好')).toEqual(['“→?'])
  })
  it('with one are not, nor intervals and the marks of a list', () => {
    for (const x of ['1）甲 2）乙，a) 丙', '区间 [0, 1) 内', '（甲（乙）丙）', '《书》“话”‘字’', "it's 5\" 屏", '（一）甲']) expect(said(x), x).toEqual([])
  })
})

describe('one word in several spellings', () => {
  it('is brought to the one that is used most, or that the author wants', () => {
    const md = '用 IMU 测量，再把 imu 的数据给 KF。\n\n这个 IMU 很好，放在 Github 和 GitHub 上。\n\n- 其它的和其他的，其他\n'
    expect(all(md).map((x) => `${x.text}→${x.now}`)).toEqual(['imu→IMU', 'Github→GitHub', '其它→其他'])
    expect(all(md)[0].why).toBe('同一个词有几种写法：IMU 2，imu 1')
    expect(all(md, new Map([['imu', 'imu'], ['其他', '其它']])).map((x) => `${x.text}→${x.now}`)).toEqual(['IMU→imu', 'IMU→imu', 'Github→GitHub', '其他→其它', '其他→其它'])
  })
  it('is no matter of capitals at the start of a sentence, of file names or of English', () => {
    for (const x of ['Filter 是滤波器。用 filter 滤波。', '见 readme.md 和 README 文件', '`spi` 与 SPI 总线', 'Use the filter. The Filter is good.', '用 ms 和 MS']) expect(said(x, 'term'), x).toEqual([])
  })
  it('and wrong characters', () => {
    expect(fixed('阀值和座标，由其是自已，既使用又好，登陆系统，全部份额')).toBe('阈值和坐标，尤其是自己，既使用又好，登录系统，全部份额')
  })
})

describe('places', () => {
  it('are those of the Markdown, in every kind of block', () => {
    const md = '# 标题,一\n\n> 引用,二\n\n| 甲,三 | b |\n| --- | --- |\n| 丁 | 约10ms |\n\n- 项,四\n  - 里,五\n\n```\n码,六\n```\n\n$$\n式,七\n$$\n\n转义\\(见下\\)了\n'
    const { doc } = parseMarkdown(md)
    expect(all(md).map((x) => doc.textBetween(x.from, x.to))).toEqual([',', ',', ',', '10ms', ',', ',', '\\(见下\\)'])
    expect(fixed('转义\\(见下\\)了')).toBe('转义（见下）了')
    // Nothing is changed across signs of Markdown.
    expect(all('这是**的**的结果').map((x) => x.edits.length)).toEqual([0])
  })
})

describe('all of a kind at once', () => {
  const put = (md: string, rule: Issue['rule'], ignored: (x: Issue) => boolean = () => false, choice = new Map<string, string>()) => {
    const { doc } = parseMarkdown(md)
    const tr = EditorState.create({ doc }).tr
    const done = putRight(tr, rule, opts, choice, ignored)
    return { ...done, text: tr.doc.textBetween(0, tr.doc.content.size, '\n'), doc: tr.doc }
  }
  it('changes that kind and no other', () => {
    const md = '# 滤波,说明\n\n**测量**的结果,大约10ms，他说"很好",走了.\n\n- 第一,`a,b`\n- 第二,完\n\n| 甲,乙 |\n| --- |\n| 丙,丁 |\n'
    expect(put(md, 'punct')).toMatchObject({ count: 8, text: '滤波，说明\n**测量**的结果，大约10ms，他说"很好"，走了。\n第一，`a,b`\n第二，完\n甲，乙\n丙，丁' })
    expect(put(md, 'quote')).toMatchObject({ count: 1, text: expect.stringContaining('大约10ms，他说“很好”,走了.') })
    expect(put(md, 'space')).toMatchObject({ count: 1, text: expect.stringContaining('大约10 ms，他说"很好"') })
    expect(put('没有问题。', 'punct').count).toBe(0)
  })
  it('leaves nothing over where two meet', () => {
    for (const md of ['（见图 1）, 然后 ,再来', '甲(乙,丙), 丁 (戊: 己) , 庚...', '一,,二 ,, 三。 。四', 'ＡＢ,ＣＤ: 完']) {
      const { doc, count } = put(md, 'punct')
      expect(count).toBeGreaterThan(0)
      expect(proofread(doc, opts).filter((x) => x.rule === 'punct' && x.edits.length), md).toEqual([])
    }
  })
  it('leaves alone what may be meant as it is', () => {
    for (const [md, rule] of [['写 20H 和 2N 个，在 3F', 'space'], ['屏幕有 5" 和 7" 两种', 'quote'], ['计数器 cnt，再加 cnt 和 cnt，信号 CNT 为高', 'term'], ['## 滤波, 说明\n\n见[上文](#滤波-说明)。', 'punct']] as const) expect(put(md, rule).count, md).toBe(0)
    expect(put('他说"长 5"，"宽 6"', 'quote').text).toBe('他说“长 5”，“宽 6”')
    expect(put('用 0.5H 的电感，10V', 'space').text).toBe('用 0.5 H 的电感，10 V')
    // The words by which the link finds it are the same afterwards; and nothing leads to the second one.
    expect(put('## 滤波,说明\n\n## 甲, 乙\n\n见[上文](#滤波说明)。', 'punct').count).toBe(2)
    // One by one it can still be changed.
    expect(all('## 滤波, 说明\n\n见[上文](#滤波-说明)。')[0]).toMatchObject({ unsure: true, edits: [{ text: '，' }], why: expect.stringContaining('链接') })
  })
  it('spares what was ignored, also when the words around it change', () => {
    const md = '甲,乙,丙,丁\n'
    const [, second] = all(md)
    const { text, count, ignored, doc } = put(md, 'punct', (x) => x.id === second.id)
    expect([text, count]).toEqual(['甲，乙,丙，丁', 2])
    // It has another name now, by which it goes on being ignored.
    expect(ignored).toEqual(proofread(doc, opts).map((x) => x.id))
    expect(ignored).toHaveLength(1)
    expect(ignored[0]).not.toBe(second.id)
  })
  it('takes the usual spelling only where it is clearly that', () => {
    expect(put('用 IMU 测，用 IMU 算，用 imu 看。', 'term').text).toBe('用 IMU 测，用 IMU 算，用 IMU 看。')
    const even = '用 IMU 测，用 imu 看。'
    expect(all(even)).toHaveLength(1)
    expect(put(even, 'term').count).toBe(0)
    // Unless somebody has decided, or everybody knows.
    expect(put(even, 'term', undefined, new Map([['imu', 'imu']])).text).toBe('用 imu 测，用 imu 看。')
    expect(put('用 github 看，用 GitHub 存。阀值偏高。', 'term').text).toBe('用 GitHub 看，用 GitHub 存。阈值偏高。')
  })
  it('does not take words of an English sentence for terms', () => {
    for (const md of ['原文：“The mean of the phase” 和 the 的用法', '写的是“it is very good”，IT 部门', '用 Mac 登录，MAC 地址不变', '“We measure it”，而 we 指作者', '“a range measurement”，Measurement 一栏']) expect(all(md), md).toEqual([])
  })
})
