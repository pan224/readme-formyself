import { describe, expect, it } from 'vitest'
import { remarkOf } from '../../src/renderer/editor/remarks'

describe('comments', () => {
  it('are notes if they are for people', () => {
    expect(remarkOf('<!-- 要改 -->')).toBe('要改')
    expect(remarkOf('<!--\n  第一行\n  第二行\n-->\n')).toBe('第一行\n第二行')
    expect(remarkOf('<!-- 一 -->\n<!-- 二 -->')).toBe('一\n二')
    expect(remarkOf('<!-- more data is needed here -->')).toBe('more data is needed here')
    expect(remarkOf('<!-- TODO: check -->')).toBe('TODO: check')
  })
  it('are left alone if they are for programs, empty, or have something beside them', () => {
    for (const x of ['<!-- more -->', '<!-- toc -->', '<!-- /TOC -->', '<!-- prettier-ignore -->', '<!-- markdownlint-disable MD033 -->', '<!-- #region a -->', '<!-- endregion -->', '<!-- START_SECTION:x -->', '<!-- badges:start -->', '<!-- <img src="a.png"> -->', '<!-- | a | b | -->', '<!-- # Title -->', '<!-- -->', '<!---->', '', 'text', '<!-- a --> text', '<div><!-- a --></div>', '<!-- open']) expect(remarkOf(x), x).toBeNull()
  })
})
