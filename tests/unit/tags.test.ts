import { describe, expect, it } from 'vitest'
import { normalizeLabel, parseInline } from '../../src/renderer/editor/inline'
import { altOf, imageOf, withAlt } from '../../src/renderer/editor/tags'

const refs = new Map([[normalizeLabel('fig'), { href: 'a.png', title: '' }]])
const read = (text: string) => {
  const [x, more] = parseInline(text, { refs } as never)
  expect(more, text).toBeUndefined()
  return imageOf(text, x)!
}

describe('words for a picture', () => {
  it('changes nothing else', () => {
    expect(withAlt(read('![a](b.png "c")'), '新的')).toBe('![新的](b.png "c")')
    expect(withAlt(read('![a](<b c.png>)'), '')).toBe('![](<b c.png>)')
    expect(withAlt(read('<img src="b.png" alt="a" width="30%"/>'), '新的')).toBe('<img src="b.png" alt="新的" width="30%"/>')
    expect(withAlt(read('<img src="b.png">'), '新的')).toBe('<img src="b.png" alt="新的">')
  })
  it('keeps the name by which a picture is referred to', () => {
    for (const text of ['![fig]', '![fig][]', '![x][fig]']) expect(withAlt(read(text), '新的')).toBe('![新的][fig]')
  })
  it('comes back as it was given', () => {
    for (const words of ['增益 [dB]', ']', '[', '[[a]] ]]', 'a\\', 'a\\\\', 'C:\\图\\', 'x < 1 & y > 2', '&amp; "引号"', '`code` 和 $x_1$', '[a](b)', '\\\\[']) {
      for (const text of ['![a](b.png "c")', '<img src="b.png" alt="a" width="30%" />', '![fig]']) {
        const next = withAlt(read(text), words)
        const img = read(next)
        expect(img.href, next).toBe(read(text).href)
        expect(altOf(img), next).toBe(words)
        // Written again without a change, it stays.
        expect(withAlt(img, altOf(img))).toBe(next)
      }
    }
  })
})
