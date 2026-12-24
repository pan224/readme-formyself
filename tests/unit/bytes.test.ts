import { describe, expect, it } from 'vitest'
import { bytesOf, textOf } from '../../src/shared/bytes'

describe('text with bytes that are not UTF-8', () => {
  const same = (...bytes: number[]) => { const buf = Buffer.from(bytes); expect([...bytesOf(textOf(buf))]).toEqual(bytes); return textOf(buf) }
  it('keeps every byte', () => {
    expect(same(...Buffer.from('a中😀é\n'))).toBe('a中😀é\n')
    expect(same(0xd6, 0xd0, 0x0a)).toBe('\uDCD6\uDCD0\n')
    // Cut off, too long a form, half a pair, beyond the last character.
    for (const bytes of [[0xe4, 0xb8], [0xf0, 0x9f, 0x98, 0x41], [0xc0, 0x80], [0xe0, 0x80, 0x80], [0xed, 0xa0, 0x80], [0xf4, 0x90, 0x80, 0x80], [0xff, 0xfe, 0x80]]) same(...bytes)
    // The byte after a whole pair is no part of it.
    expect(same(...Buffer.from('😀'), 0xb8)).toBe('😀\uDCB8')
  })
  it('agrees with the decoder of the browser about what is damaged', () => {
    let seed = 7
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n }
    const lead = [0x41, 0xc3, 0xe4, 0xe0, 0xed, 0xef, 0xf0, 0xf4, 0x80, 0xa0, 0x9f, 0xbf, 0xb8]
    for (let i = 0; i < 20_000; i++) {
      const bytes = Array.from({ length: 1 + next(8) }, () => lead[next(lead.length)])
      const text = same(...bytes)
      let ok = true
      try { new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(bytes)) } catch { ok = false }
      expect(text.isWellFormed()).toBe(ok)
    }
  })
  it('writes ordinary text as usual, also with a mark at the beginning', () => {
    expect(bytesOf('中\n')).toEqual(Buffer.from('中\n'))
    expect([...bytesOf('a\uDCFF', true)]).toEqual([0xef, 0xbb, 0xbf, 0x61, 0xff])
  })
})
