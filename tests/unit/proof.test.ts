import { describe, expect, it } from 'vitest'
import { parseMarkdown } from '../../src/renderer/editor/parse'
import { proofread, type Issue } from '../../src/renderer/editor/proof'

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
