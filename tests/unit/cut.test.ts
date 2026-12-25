import { describe, expect, it } from 'vitest'
import { schema } from '../../src/renderer/editor/schema'

describe('cutting a long text', () => {
  const text = '一段很长的文字，abc 与 **加粗**。'.repeat(40_000)
  it('gives the same pieces', () => {
    const node = schema.text(text)
    for (const [from, to] of [[0, text.length], [5, 20], [3, 5000], [text.length - 2000, text.length]]) expect(node.cut(from, to).text).toBe(text.slice(from, to))
    expect(node.cut(0)).toBe(node)
  })
  it('does not copy the rest every time, as the view does it once for each sign', () => {
    const began = performance.now()
    let rest = schema.text(text)
    for (let i = 0; i < 3000; i++) rest = rest.cut(20)
    // Copying takes more than half a second.
    expect(performance.now() - began).toBeLessThan(150)
    expect(rest.text).toBe(text.slice(60_000))
  })
})
