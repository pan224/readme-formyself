import { describe, expect, it } from 'vitest'
import { judge, saysHow } from '../../src/renderer/editor/paper'
import { captionOf, captionText } from '../../src/renderer/editor/picture'
import { parseInline } from '../../src/renderer/editor/inline'
import { parseMarkdown } from '../../src/renderer/editor/parse'

type Colour = [number, number, number, number?]
const [W, H] = [160, 100]
const paint = (at: (x: number, y: number) => Colour) => {
  const data = new Uint8ClampedArray(4 * W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set([...at(x, y), 255].slice(0, 4) as number[], 4 * (y * W + x))
  return judge(data, W, H)
}
const line = (x: number, y: number) => Math.abs(y - 50 - 30 * Math.sin(x / 12)) < 1
/** Something like a photo: colours that change slowly, with some noise. */
const photo = (x: number, y: number): Colour => [90 + 60 * Math.sin(x / 20) + (x * 7 + y * 13) % 9, 80 + 50 * Math.cos(y / 15) + (x * 5 + y * 3) % 7, 60 + (x + y) / 4]
const inside = (x: number, y: number, m: number) => x >= m && y >= m && x < W - m && y < H - m

describe('pictures with a light ground', () => {
  it('are charts, on white, on light grey or on nothing', () => {
    expect(paint((x, y) => (line(x, y) ? [30, 80, 200] : [255, 255, 255]))).toEqual({ lift: 1, art: true })
    const grey = paint((x, y) => (line(x, y) ? [30, 30, 30] : inside(x, y, 20) ? [255, 255, 255] : [240, 240, 240]))
    expect(grey?.art).toBe(true)
    expect(grey?.lift).toBeCloseTo(255 / 240)
    expect(paint((x, y) => (line(x, y) ? [0, 0, 0, 255] : [0, 0, 0, 0]))).toEqual({ lift: 1, art: true })
    // Bars have an area, but of one colour.
    expect(paint((x, y) => (x % 30 > 8 && y > 40 && inside(x, y, 6) ? [70, 120, 180] : [255, 255, 255]))?.art).toBe(true)
  })
  it('are photos with a white edge too, which stay as they are at night', () => {
    expect(paint((x, y) => (inside(x, y, 22) ? photo(x, y) : [255, 255, 255]))).toEqual({ lift: 1, art: false })
    expect(paint((x, y) => (inside(x, y, 34) ? photo(x, y) : [255, 255, 255]))).toEqual({ lift: 1, art: false })
  })
  it('are not photos, dark pages, coloured or empty areas', () => {
    expect(paint(photo)).toBe(null)
    expect(paint((x, y) => (line(x, y) ? [230, 230, 230] : [30, 30, 40]))).toBe(null)
    expect(paint((x, y) => (line(x, y) ? [30, 30, 30] : [255, 240, 200]))).toBe(null)
    expect(paint(() => [255, 255, 255])).toBe(null)
    // White lines, drawn for a dark page.
    expect(paint((x, y) => (line(x, y) ? [255, 255, 255, 255] : [0, 0, 0, 0]))).toBe(null)
    expect(judge(new Uint8ClampedArray(4 * 16), 4, 4)).toBe(null)
  })
  it('can be left out by the author', () => {
    expect(['mix-blend-mode:normal', 'width:50%; mix-blend-mode : multiply', 'width:50%', undefined, 'x-mix-blend-mode:normal'].map(saysHow)).toEqual([true, true, false, false, false])
  })
})

describe('captions', () => {
  const opts = { math: true, sub: true, sup: true, highlight: true, refs: new Map() }
  const of = (text: string) => {
    const node = parseMarkdown(text).doc.child(0)
    const c = captionOf(node, parseInline(node.textContent, opts))
    return c && captionText(c, '7')
  }
  it('are the descriptions of pictures that stand alone', () => {
    expect(of('![滚转角：**蓝**为滤波](a/roll.png)')).toBe('图 7　滚转角：蓝为滤波')
    expect(of('  <img src="a.png" width="50%" alt="静止 60 s &lt; 1°" />')).toBe('图 7　静止 60 s < 1°')
    expect(of('![Roll angle at rest](roll.png "题")')).toBe('图 7　Roll angle at rest')
    // Inserted, a picture is called like its file, and this name was meant to be read.
    expect(of('![滚转角曲线](image_md/2-1-滚转角曲线.png)')).toBe('图 7　滚转角曲线')
  })
  it('are what somebody has called a picture, if only “截图”', () => {
    expect(of('![截图](asset/x/image/安装-2-截图.png)')).toBe('图 7　截图')
    expect(of('![照片](照片.jpg)')).toBe('图 7　照片')
  })
  it('do not mind notes beside the picture', () => {
    for (const x of ['![滚转角](a.png)<!-- 换一张清楚的 -->', '<img src="a.png" alt="滚转角" /> <!-- 一 --><!-- 二 -->']) expect(of(x)).toBe('图 7　滚转角')
    expect(of('![滚转角](a.png)<!-- 换一张 -->文字')).toBeNull()
  })
  it('keep the number that the author has given', () => {
    expect(['图 3-2 滚转角', '图3 滚转角', 'Figure 4: Roll', 'Fig. 5 Roll', '附图一 流程'].map((x) => of(`![${x}](a.png)`))).toEqual(['图 3-2 滚转角', '图3 滚转角', 'Figure 4: Roll', 'Fig. 5 Roll', '附图一 流程'])
    expect(of('![图像处理的流程](a.png)')).toBe('图 7　图像处理的流程')
  })
  it('are not the names of files, and not for pictures within a text', () => {
    for (const x of ['![](a.png)', '![image](a.png)', '![截图 2026-12-24](a.png)', '![屏幕截图 2026-12-24 101112](x.png)', '![微信图片_20261224](x.png)', '![roll_v3](2-1-roll_v3.png)', '![roll](roll.png)', '![a b.PNG](x.png)', '![2026-12](x.png)',
      '看![滚转角](a.png)', '![滚转角](a.png) ![航向角](b.png)', '# ![滚转角](a.png)', '[![滚转角](a.png)](b.md)', '文字']) expect([x, of(x)]).toEqual([x, null])
  })
})
