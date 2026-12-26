import { describe, expect, it } from 'vitest'
import { chapterFinder, imageRefs, sectionNumbers } from '../../src/renderer/editor/image-refs'
import { parseMarkdown } from '../../src/renderer/editor/parse'
import { localFile, resolveSrc } from '../../src/renderer/editor/paths'
import { chapterName, imageFolder, ownFolders, imageName, leadsTo, mayMention, mentionCounter, nameBefore, nameSought, oneOf, parseImageName } from '../../src/shared/image-names'
import { defaultSettings, migrateSettings, sanitizeSettings } from '../../src/shared/settings'

const opts = { refs: new Map() } as unknown as Parameters<typeof imageRefs>[1]

describe('image names', () => {
  it('make a chapter title fit for a file name', () => {
    expect(chapterName('  案头 清单: 笔/墨?  ')).toBe('案头_清单_笔_墨')
    expect(chapterName('v1.2-3 ...')).toBe('v1.2_3')
    expect(chapterName('字'.repeat(60))).toHaveLength(40)
    expect(chapterName('???')).toBe('')
  })
  it('are read back as they were made', () => {
    for (const [chapter, n, original] of [['案头清单', 1, '照片'], ['a-b', 12, ''], ['2.1', 3, 'IMG-2024-01'], [chapterName('Q3-2024'), 2, '1']] as const) {
      expect(parseImageName(imageName(chapter, n, original))).toEqual({ chapter, n, original })
    }
    expect(parseImageName('photo')).toBeNull()
  })
  it('are found in a text, whole and in either writing', () => {
    const count = mentionCounter('![](image_md/%E4%B8%80-1.png) <img src="二-1.png"> [x]: 11-1.png 一-1-猫.png')
    expect(['一-1.png', '二-1.png', '1-1.png', '11-1.png', '猫.png', '一-1-猫.png'].map(count)).toEqual([1, 1, 0, 1, 0, 1])
  })
  it('are told from files of the same name in other folders', () => {
    const file = 'D:\\文 档\\w (1)\\image_md\\T-1.png'
    const leads = (text: string, dir: string) => leadsTo(text, dir)(file)
    for (const text of ['![](image_md/T-1.png)', '![](./image_md/T-1.png "t")', '<img src=image_md/T-1.png>', '[x]: image\\_md/T-1.png', '![](image_md\\T-1.png?v=2)', '![](IMAGE_MD/t-1.PNG)', '![](file:///D:/%E6%96%87%20档/w%20(1)/image_md/T-1.png)', '![](<D:/文 档/w (1)/image_md/T-1.png>)', '![](/image_md/T-1.png)']) expect(leads(text, 'D:\\文 档\\w (1)'), text).toBe(true)
    expect(leads('![](../w%20%281%29/image_md/T-1.png)', 'D:\\文 档\\x')).toBe(true)
    expect(leads('see <w (1)/image_md/T-1.png>', 'D:\\文 档')).toBe(true)
    expect(leads('![](T-1.png)', 'D:\\文 档\\w (1)\\image_md')).toBe(true)
    for (const [text, dir] of [['![](image_md/T-1.png)', 'D:\\文 档\\x'], ['![](image_md/T-1.png)', 'D:\\文 档'], ['![](T-1.png)', 'D:\\文 档\\w (1)'], ['![](image_md/XT-1.png)', 'D:\\文 档\\w (1)'], ['![](https://x.org/image_md/T-1.png)', 'D:\\文 档\\x']]) expect(leads(text, dir), text).toBe(false)
    expect(leadsTo('![](//server/share/a.png)', 'D:\\x')('\\\\server\\share\\a.png')).toBe(true)
  })
  it('go to the folder of the settings or of the document', () => {
    expect(imageFolder(defaultSettings, null, 'a')).toBe('./asset/a/image')
    // Windows takes no such name for a folder, and a name is not a pattern.
    expect(imageFolder(defaultSettings, null, 'v1. . ')).toBe('./asset/v1/image')
    expect(imageFolder(defaultSettings, null, "$&$'")).toBe("./asset/$&$'/image")
    expect(ownFolders(defaultSettings, null, 'a')).toEqual(['./asset/a/image', './asset/a/other', './image_md'])
    expect(ownFolders({ ...defaultSettings, imageFolder: './pics' }, null, 'a')).toEqual(['./pics', './pics'])
    expect(ownFolders(defaultSettings, './x/image/', 'a')).toEqual(['./x/image/', './x/other/'])
    expect(imageFolder({ ...defaultSettings, imageInsertAction: 'none' }, null, 'a')).toBeNull()
    expect(imageFolder({ ...defaultSettings, imageInsertAction: 'none' }, './${filename}-img', 'a')).toBe('./a-img')
  })
})

describe('image places', () => {
  const md = [
    '![x](top.png)', '# 标题', '![](<a b.png> "t") [file](a%20b.png)', '## 一', '- 列表 **![](1.png)**', '<img src="2.png" alt="z" />',
    '| a |\n| --- |\n| ![](3.png) |', '```\n![](code.png)\n```', '<div>\n<img src=\'4.png\'>\n</div>', '`![](code2.png)` ![r][ref]', '## 二', 'text <img alt="" src="5.png"> ![](6.png)', '[ref]: ref.png'
  ].join('\n\n')
  it('finds every address with its exact range', () => {
    const { doc } = parseMarkdown(md)
    const refs = imageRefs(doc, opts)
    expect(refs.map((r) => r.src)).toEqual(['top.png', 'a b.png', 'a%20b.png', '1.png', '2.png', '3.png', '4.png', '5.png', '6.png'])
    for (const r of refs) expect(doc.textBetween(r.from, r.to).replace(/^<(.*)>$/, '$1')).toBe(r.src)
    const chapter = chapterFinder(doc, opts, 'chapter', '文件')
    expect(refs.map((r) => chapter(r.from))).toEqual(['文件', '标题', '标题', '一', '一', '一', '一', '二', '二'])
    const number = chapterFinder(doc, opts, 'number', '文件')
    expect(refs.map((r) => number(r.from))).toEqual(['0', '0', '0', '1', '1', '1', '1', '2', '2'])
  })
  it('numbers sections, leaving out a single title', () => {
    expect(sectionNumbers([1, 2, 3, 3, 2, 3])).toEqual(['0', '1', '1.1', '1.2', '2', '2.1'])
    expect(sectionNumbers([1, 2, 1, 2])).toEqual(['1', '1.1', '2', '2.1'])
    expect(sectionNumbers([2, 4, 2])).toEqual(['1', '1.0.1', '2'])
    expect(sectionNumbers([])).toEqual([])
    expect(sectionNumbers([1])).toEqual(['0'])
  })
  it('gives a file that changed another address for the same name', () => {
    const ctx = { docPath: 'D:\\n\\a.md', rootUrl: null, versions: new Map([['d:\\n\\image_md\\一-1.png', 2]]) }
    expect(resolveSrc('image_md/一-1.png', ctx)).toMatch(/\?v=2$/)
    expect(localFile('./image_md/%E4%B8%80-1.png', ctx)).toBe('D:\\n\\image_md\\一-1.png')
    expect(localFile('https://x/y.png', ctx)).toBeNull()
  })
})

describe('settings of older versions', () => {
  const old = { theme: 'minimal', darkTheme: 'night', separateDarkTheme: false, imageInsertAction: 'copyToAssets', imageFolder: './assets', imageDotSlash: true, fontSize: 18 }
  const now = (raw: unknown) => sanitizeSettings(migrateSettings(raw))
  it('get the new image folder unless another was chosen', () => {
    expect(now(old)).toMatchObject({ imageInsertAction: 'copyToFolder', imageFolder: defaultSettings.imageFolder, imageDotSlash: true, fontSize: 18 })
    expect(now({ version: 4, imageInsertAction: 'copyToFolder', imageFolder: './image_md' }).imageFolder).toBe('./asset/${filename}/image')
    // Somebody who goes back to it means it.
    expect(now({ version: 5, imageInsertAction: 'copyToFolder', imageFolder: './image_md' }).imageFolder).toBe('./image_md')
    expect(now({ version: 4, imageFolder: './图' }).imageFolder).toBe('./图')
    expect(now({ ...old, imageInsertAction: 'copyToFolder', imageFolder: './pics' })).toMatchObject({ imageInsertAction: 'copyToFolder', imageFolder: './pics' })
    expect(now({ ...old, imageInsertAction: 'upload' }).imageInsertAction).toBe('upload')
  })
  it('keep showing the theme they showed', () => {
    expect(now(old)).toMatchObject({ colorMode: 'light', theme: 'minimal', darkTheme: 'night' })
    expect(now({ ...old, theme: 'ciqing' })).toMatchObject({ colorMode: 'dark', theme: 'sujian', darkTheme: 'ciqing' })
    expect(now({ ...old, separateDarkTheme: true })).toMatchObject({ colorMode: 'system', theme: 'minimal', darkTheme: 'night' })
  })
  it('are brought into range', () => {
    expect(now({ version: 2, zoom: -1, fontSize: 900, colorMode: 'pink', imageNaming: 'chapter', textWidth: NaN })).toEqual({ ...defaultSettings, zoom: 0.5, fontSize: 32 })
  })
  it('of the second version start with the last folder, unless something else was chosen', () => {
    expect(now({ version: 2, onLaunch: 'new', theme: 'minimal' })).toMatchObject({ onLaunch: 'lastFolder', theme: 'minimal' })
    expect(now({ version: 2, onLaunch: 'lastFile' }).onLaunch).toBe('lastFile')
    expect(now({ version: 3, onLaunch: 'new' }).onLaunch).toBe('new')
  })
  it('know whether the toolbox was folded up or gone', () => {
    const box = (raw: object) => { const { toolboxShown, toolboxOpen } = now({ version: 5, ...raw }); return [toolboxShown, toolboxOpen] }
    expect(box({ toolboxVisible: true, toolboxStrip: false })).toEqual([true, true])
    expect(box({ toolboxVisible: false, toolboxStrip: true })).toEqual([true, false])
    // Opened again, it was all there.
    expect(box({ toolboxVisible: false, toolboxStrip: false })).toEqual([false, true])
    expect(box({})).toEqual([true, true])
  })
  it('are changed only once', () => {
    expect(now({ version: 2, imageInsertAction: 'copyToAssets', imageFolder: './assets' }).imageInsertAction).toBe('copyToAssets')
    expect(now(undefined)).toEqual(defaultSettings)
  })
})

describe('a file may be mentioned', () => {
  it('in any spelling', () => {
    const used = (text: string, name = 'a b_(1)&c.png') => mayMention(text)(name)
    expect(used('![](x/a&#32;b_(1)&amp;c.png)') && used('<img src="a&#x20;b_(1)&#38;c.png">')).toBe(true)
    expect(leadsTo('![](p/c&#32;d.svg)', 'D:\\x')('D:\\x\\p\\c d.svg')).toBe(true)
    expect(used('![](image_md/a b_(1)&c.png)')).toBe(true)
    expect(used('![](image_md/A%20b_%281%29&C.PNG)')).toBe(true)
    expect(used('<img src="a b_(1)&amp;c.png">')).toBe(true)
    expect(used('![](<a b\\_\\(1\\)&c.png>)')).toBe(true)
    expect(used('a b_(2)&c.png 100% %zz')).toBe(false)
  })
  it('and one look at a text for all names says the same as a look for each', () => {
    let seed = Number(process.env.FUZZ_SEED ?? 7)
    const random = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
    const pick = <T>(list: T[]): T => list[random(list.length)]
    // Endings that begin with another, names without one, and letters that mean something in a pattern.
    const ends = ['.png', '.jp', '.jpg', '.jpeg', '.tar.gz', '.gz', '', '.p']
    const word = () => Array.from({ length: 1 + random(4) }, () => pick(['a', 'b', '图', '.', '(', '+', ' ', '1'])).join('')
    for (let round = 0; round < 300; round++) {
      const names = Array.from({ length: 1 + random(6) }, () => word() + pick(ends)).filter(Boolean)
      const text = Array.from({ length: random(12) }, () => pick([word(), pick(names), pick(names).slice(1), pick(ends), '\n'])).join(pick(['', ' ', '/']))
      expect([names, text, oneOf(names)(text)]).toEqual([names, text, names.some((n) => text.includes(n))])
    }
    const many = Array.from({ length: 40 }, (_, i) => `a.x${i}`)
    expect([oneOf(many)('b a.x39'), oneOf(many)('b a.x4'), oneOf(many)('b a.x'), oneOf([])('a')]).toEqual([true, true, false, false])
    expect([oneOf(['a.jp', 'b.jpg'])('x b.jpg'), oneOf(['b.jpg', 'a.jp'])('x a.jpg'), oneOf(['a.p', 'b.png'])('b.png'), oneOf(['a.png', 'b.p'])('b.png'), oneOf(['a.jp', 'b.jpg'])('x c.jpg a.jq')]).toEqual([true, true, true, true, false])
    // With it nothing is found that was not found without it, and nothing is missed.
    for (const text of ['![](image_md/A%20b_%281%29&C.PNG)', '<img src="a b_(1)&amp;c.png">', '![](<a b\\_\\(1\\)&c.png>)', 'a b_(2)&c.png 100% %zz', '']) {
      for (const names of [['a b_(1)&c.png'], ['x.png', 'A B_(1)&C.png'], ['x.png']]) {
        const any = oneOf(names.map(nameSought))
        expect(names.map(mayMention(text, any))).toEqual(names.map(mayMention(text)))
      }
    }
  })
})

describe('a picture copied from another place', () => {
  it('loses the chapter and the number it had there', () => {
    const before = (stem: string, folder = 'D:\\图', ...chapters: string[]) => nameBefore(stem, folder, ['误差', '标定', ...chapters])
    expect(before('误差-7-截图')).toBe('截图')
    expect(before('标定-2-截图')).toBe('截图')
    expect(before('安装-7-截图', 'D:\\x\\asset\\笔记\\image')).toBe('截图')
    expect(before('安装-7-截图', 'D:/x/image_md')).toBe('截图')
    // Anywhere else that may be the name that somebody has given it.
    expect(before('安装-7-截图')).toBe('安装-7-截图')
    expect(before('截图')).toBe('截图')
    expect(before('1-2-方案', 'D:\\图', '1')).toBe('1-2-方案')
    // Pasted ones had only a chapter and a number.
    expect(before('误差-7')).toBe('')
  })
})
